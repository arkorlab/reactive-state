import {
  type ClassDeclaration,
  type ClassLikeDeclaration,
  type FunctionDeclaration,
  isBinaryExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isExpression,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isIdentifier,
  isParameterDeclaration,
  isTypeAssertion,
  isVariableDeclaration,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { selectedValue } from './middleware-selections.ts';
import { assignedTo, declaringOf, type Given } from './write-declarations.ts';

/**
 * Every value a class value may be, through lexical aliases, conditions and the replacements of a
 * binding, as base lookups read it (`cross-inheritance.ts`, `cross-targets.ts`): the classes it may
 * name, what else it may be, which the code does not show to be a class, and whether a pattern gives
 * a binding on the way a value the code does not show (`unresolved`).
 */

/**
 * The values a class value may be, and whether one a pattern gives a binding stays unread. `branched`
 * says that the walk passed a condition, a logical operand or a binding given more than its
 * declaration's value, which may name one value twice: two names of one pattern give one initializer.
 */
export interface Candidates {
  readonly values: readonly Node[];
  readonly unresolved: boolean;
  readonly branched?: boolean;
}

/** A binding an assignment may give another value. */
type Binding = ClassDeclaration | FunctionDeclaration | ParameterDeclaration | VariableDeclaration;

/** Operators whose result may be either operand, before a class is selected. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The lexical values a class alias may be: a name's declaration, an initializer, either branch. */
function localValues(value: Node): readonly Node[] {
  if (isIdentifier(value)) {
    const declared = declaringOf(value);
    if (declared?.own !== undefined) return [declared.own];
    return declared?.variable === undefined ? [] : [declared.variable];
  }
  if (isVariableDeclaration(value) || isParameterDeclaration(value)) {
    return value.initializer === undefined ? [] : [value.initializer];
  }
  if (isConditionalExpression(value)) {
    return [value.whenTrue, value.whenFalse];
  }
  if (isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.CommaToken) {
    return [value.right];
  }
  if (isBinaryExpression(value) && EITHER.has(value.operatorToken.kind)) {
    return [value.left, value.right];
  }
  return isTypeAssertion(value) ? [value.expression] : [];
}

/** Whether `node` declares a binding an assignment may give another value. */
function isBinding(node: Node): node is Binding {
  return (
    isClassDeclaration(node) ||
    isFunctionDeclaration(node) ||
    isVariableDeclaration(node) ||
    isParameterDeclaration(node)
  );
}

/**
 * What assignments give a binding: each whole value, `Parent = class { … }`, and what a pattern
 * selects of a value the code writes, `[Parent] = [class { … }]`, through constants too; a
 * selection the code does not show, `({ Parent } = mod)`, stays unread.
 */
function assignedValues(binding: Binding): Candidates {
  const values: Node[] = [];
  let unresolved = false;
  for (const given of assignedTo(binding)) {
    const selected = selectionOf(given);
    if (selected === undefined) unresolved = true;
    else values.push(selected);
  }
  return { values, unresolved };
}

/** The value an assignment gives, or what its pattern selects of it; none the code does not show. */
export function selectionOf({ value, keys }: Given): Node | undefined {
  if (keys.length === 0) return value;
  const named = keys.flatMap((key) => (key === undefined ? [] : [key]));
  return named.length === keys.length ? selectedValue(value, named) : undefined;
}

/**
 * The possible class values, stopping at classes rather than inspecting data they retain; a binding
 * keeps what assignments give it beside its declaration, and says where a pattern's stays unread.
 */
export function candidatesOf(value: Node): Candidates {
  const pending = [value];
  const seen = new Set<Node>();
  const values: Node[] = [];
  let unresolved = false;
  let branched = false;
  while (pending.length > 0) {
    const each = pending.pop();
    if (each === undefined) break;
    const at = isExpression(each) ? unwrapped(each) : each;
    if (seen.has(at)) continue;
    seen.add(at);
    const assigned = isBinding(at) ? assignedValues(at) : { values: [], unresolved: false };
    unresolved ||= assigned.unresolved;
    branched ||= assigned.values.length > 0;
    if (isClassDeclaration(at) || isClassExpression(at) || isFunctionDeclaration(at)) {
      values.push(at);
      pending.push(...assigned.values);
      continue;
    }
    const local = localValues(at);
    branched ||= local.length > 1;
    const next = [...local, ...assigned.values];
    if (next.length === 0) values.push(at);
    else pending.push(...next);
  }
  return { values, unresolved, branched };
}

/** The possible class values of `candidatesOf`, whatever stays unread. */
export function possibleValues(value: Node): readonly Node[] {
  return candidatesOf(value).values;
}

/**
 * Every value a class's `extends` may name, through lexical aliases and binding replacements; where
 * a pattern gives a binding on the way what the code does not show, the extends value itself, which
 * is no class written there.
 */
export function extendedValues(declared: ClassLikeDeclaration): readonly Node[] {
  return (declared.heritageClauses ?? []).flatMap((clause) => {
    return clause.token === SyntaxKind.ExtendsKeyword
      ? clause.types.flatMap((type) => {
          if (!isExpressionWithTypeArguments(type)) return [];
          const { values, unresolved } = candidatesOf(type.expression);
          return unresolved ? [...values, type.expression] : values;
        })
      : [];
  });
}
