import {
  type ClassLikeDeclaration,
  type Expression,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isExpressionWithTypeArguments,
  isSourceFile,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf, possibleValues } from './class-candidates.ts';
import { type BaseReading, type HeldMethods, ownReceiverMethods } from './held-methods.ts';
import { knownMethodNames, uncertainMethods } from './method-uncertainty.ts';

/** The finite number of precise chain choices retained before a conservative class-graph union. */
const MAX_CHAINS = 128;

/** Every source-written class a local declaration or value may name, through lexical aliases. */
export function localClasses(value: Node): readonly ClassLikeDeclaration[] {
  return possibleValues(value).filter(
    (each) => isClassDeclaration(each) || isClassExpression(each),
  );
}

/** The classes an extends value may name, and whether a replacement it may be stays unread. */
interface BaseClasses {
  readonly classes: readonly ClassLikeDeclaration[];
  readonly unresolved: boolean;
}

/** Local classes and imported leaves of an extends value, with retained static data kept apart. */
function classesOf(value: Expression, bases: BaseCandidates): BaseClasses {
  const classes = new Set<ClassLikeDeclaration>();
  const { values, unresolved } = candidatesOf(value);
  for (const each of values) {
    if (isClassDeclaration(each) || isClassExpression(each)) {
      classes.add(each);
    } else if (isExpression(each)) {
      for (const imported of bases(each)) classes.add(imported);
    }
  }
  return { classes: [...classes], unresolved };
}

/** A chain whose base an unread replacement may be leaves each name it does not define unresolved. */
function unreadBase(methods: HeldMethods): HeldMethods {
  const copy = new Map(methods);
  uncertainMethods(copy, knownMethodNames(methods));
  return copy;
}

/** Every source class an imported extends value may name. */
export type BaseCandidates = (value: Expression) => readonly ClassLikeDeclaration[];

/**
 * A receiver's methods for every possible source-written inheritance chain. Each chain uses the ordinary
 * class precedence rules; methods of different chains remain candidates rather than overwriting
 * one another when an alias may name more than one imported base. A larger candidate graph retains
 * all reachable base bodies conservatively after the precise chain budget is exhausted.
 */
export function methodsWithBases(
  read: (base: BaseReading) => readonly HeldMethods[],
  bases: BaseCandidates,
): readonly HeldMethods[] {
  const pending: Choice[] = [{ selected: new Map(), unknown: new Set() }];
  const methods: HeldMethods[] = [];
  const known = new Map<Expression, BaseClasses>();
  const budget = { overflow: false };
  const owners = new Set<ClassLikeDeclaration>();
  for (const choice of pending) {
    const selected = new Map(choice.selected);
    const state = { unread: false };
    const baseOf: BaseReading = (value) => {
      const owner = heritageOwnerOf(value);
      if (owner !== undefined) owners.add(owner);
      if (choice.unknown.has(value)) {
        state.unread = true;
        return { unread: true };
      }
      const chosen = selected.get(value);
      if (chosen !== undefined) {
        return { declared: chosen };
      }
      const candidates = knownClasses(value, known, bases);
      const [first, ...others] = candidates.classes;
      const alternatives: Choice[] = others.map((other) => {
        return {
          selected: new Map(selected).set(value, other),
          unknown: choice.unknown,
        };
      });
      if (first !== undefined && candidates.unresolved)
        alternatives.push({ selected, unknown: new Set([...choice.unknown, value]) });
      budget.overflow ||= !queued(pending, alternatives);
      if (first === undefined) {
        state.unread ||= candidates.unresolved;
        return { unread: candidates.unresolved };
      }
      selected.set(value, first);
      return { declared: first };
    };
    const found = read(baseOf);
    methods.push(...(state.unread ? found.map((each) => unreadBase(each)) : found));
  }
  if (!budget.overflow) return methods;
  // Past the budget, an unread replacement anywhere leaves every name unresolved.
  let unread = false;
  for (const each of known.values()) unread ||= each.unresolved;
  return [
    ...methods,
    ...conservativeBases(known, bases, owners),
    ...(unread ? [unreadBase(new Map())] : []),
  ];
}

/** One inheritance chain's choice: the class read for each extends value, or none it may not show. */
interface Choice {
  readonly selected: ReadonlyMap<Expression, ClassLikeDeclaration>;
  readonly unknown: ReadonlySet<Expression>;
}

/** Queues each alternative chain while the budget lasts; whether every one was queued. */
function queued(pending: Choice[], alternatives: readonly Choice[]): boolean {
  for (const alternative of alternatives) {
    if (pending.length >= MAX_CHAINS) return false;
    pending.push({ selected: new Map(alternative.selected), unknown: alternative.unknown });
  }
  return true;
}

/** The classes an extends value may name, read once. */
function knownClasses(
  value: Expression,
  known: Map<Expression, BaseClasses>,
  bases: BaseCandidates,
): BaseClasses {
  let candidates = known.get(value);
  if (candidates === undefined) {
    candidates = classesOf(value, bases);
    known.set(value, candidates);
  }
  return candidates;
}

/** Every reachable base body remains possible when precise chain enumeration reaches its budget. */
function conservativeBases(
  known: Map<Expression, BaseClasses>,
  bases: BaseCandidates,
  owners: ReadonlySet<ClassLikeDeclaration>,
): readonly HeldMethods[] {
  const pending = [...owners, ...[...known.values()].flatMap((each) => each.classes)];
  const seen = new Set<ClassLikeDeclaration>();
  const methods: HeldMethods[] = [];
  for (let declared = pending.pop(); declared !== undefined; declared = pending.pop()) {
    if (seen.has(declared)) continue;
    seen.add(declared);
    methods.push(ownReceiverMethods(declared, true), ownReceiverMethods(declared, false));
    for (const value of heritageOf(declared)) {
      pending.push(...knownClasses(value, known, bases).classes);
    }
  }
  return methods;
}

/** The explicit class heritage expressions, with implemented interfaces left out. */
function heritageOf(declared: ClassLikeDeclaration): readonly Expression[] {
  return (declared.heritageClauses ?? []).flatMap((clause) => {
    return clause.token === SyntaxKind.ExtendsKeyword
      ? clause.types.flatMap((type) =>
          isExpressionWithTypeArguments(type) ? [unwrapped(type.expression)] : [],
        )
      : [];
  });
}

/** The class whose explicit extends expression this resolver is reading, including the receiver. */
function heritageOwnerOf(value: Expression): ClassLikeDeclaration | undefined {
  for (let at = value.parent; !isSourceFile(at); at = at.parent) {
    if (isClassDeclaration(at) || isClassExpression(at)) return at;
  }
  return undefined;
}
