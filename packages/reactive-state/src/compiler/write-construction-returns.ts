import {
  type CallExpression,
  type Expression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isReturnStatement,
  isSpreadElement,
  type NewExpression,
  type Node,
  SyntaxKind,
  isSignatureDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import {
  type Construction as Constructed,
  constructionOf,
  handedArguments,
} from './constructions.ts';
import { functionSources } from './cross-functions.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { convertedOrigin } from './native-object-inputs.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import {
  callableAnswers,
  containedContext,
  followedWithin,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { heldInstanceFields } from './write-instance-field-origins.ts';
import { returnedArguments, returnedConstructionArguments } from './write-return-arguments.ts';

/** Explicit source constructor returns retain original object aliases, not a constructed field model. */

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
interface Construction {
  readonly call: NewExpression;
  readonly path: readonly string[];
  readonly selected: readonly string[];
  readonly scene: Scene;
}
const LIMIT = { paths: 8 } as const;
const PROXIES: ReadonlySet<string> = new Set(['Proxy']);

/** Ordinary function implementations and explicit own class constructors keep their original nodes. */
function constructors(value: Expression): readonly Node[] {
  const functions = functionSources(value).functions.filter((fn) => {
    return (
      (isFunctionDeclaration(fn) || isFunctionExpression(fn)) &&
      fn.asteriskToken === undefined &&
      fn.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) !== true
    );
  });
  const classes = candidatesOf(value).values.flatMap((candidate) => {
    return isClassDeclaration(candidate) || isClassExpression(candidate)
      ? candidate.members.filter(
          (member) => isConstructorDeclaration(member) && member.body !== undefined,
        )
      : [];
  });
  const found = new Set<Node>(functions);
  for (const candidate of classes) found.add(candidate);
  return [...found];
}

/** A fixed original formal list has no destructuring, default or rest execution. */
function plainParameters(fn: Node): boolean {
  return (
    isSignatureDeclaration(fn) &&
    fn.parameters.every((parameter) => {
      return (
        isIdentifier(parameter.name) &&
        parameter.initializer === undefined &&
        parameter.dotDotDotToken === undefined
      );
    })
  );
}

/** Only an inert one-return const function may reuse the existing compile-local primitive-input proof. */
function primitiveBoundary(fn: Node, call: NewExpression, answer: Expression): boolean {
  if (
    !isFunctionExpression(fn) ||
    !isIdentifier(unwrapped(answer)) ||
    nativeCallableSource(call.expression).source !== fn
  )
    return false;
  const first = fn.body.statements[0];
  return (
    fn.body.statements.length === 1 &&
    first !== undefined &&
    isReturnStatement(first) &&
    first.expression !== undefined &&
    unwrapped(first.expression) === unwrapped(answer) &&
    plainParameters(fn) &&
    (call.arguments ?? []).every(
      (value) => isIdentifier(unwrapped(value)) || framedQuietData(value),
    )
  );
}

/** The existing primitive-input conversion proof applies to each retained origin in order. */
function convertedOrigins(
  origins: readonly HeldImport[],
  path: readonly string[],
): readonly HeldImport[] {
  return origins.map((each) => convertedOrigin(each, path));
}

/** Own source returns and actual-formal selections keep the same lexical, copy and await contexts. */
function constructorOrigins(
  fn: Node,
  construction: Construction,
  held: Hold,
): readonly HeldImport[] {
  const { call, path, selected, scene } = construction;
  return callableAnswers(fn).flatMap((answer) => {
    const primitive = primitiveBoundary(fn, call, answer);
    const heldLexical = held(answer, path, returnedContext(scene));
    const lexical = primitive ? convertedOrigins(heldLexical, path) : heldLexical;
    const argumentsOfReturn = returnedConstructionArguments(fn, answer, call, {
      path: selected,
      elements: scene.elements === true,
      kept: true,
    });
    const actuals = argumentsOfReturn.flatMap(
      ({ value, path: prefix, consumed = 0, contained, uncertain, kept }) => {
        const shifted = shiftedContext(scene, consumed, prefix.length);
        const context = contained === true ? containedContext(shifted) : shifted;
        const found = held(value, [...prefix, ...path.slice(consumed)], returnedContext(context));
        const origins = kept === true ? found.map((each) => ({ ...each, kept })) : found;
        return primitive && uncertain !== true ? convertedOrigins(origins, path) : origins;
      },
    );
    const known = [...lexical, ...actuals];
    if (known.length > 0 || argumentsOfReturn.length > 0 || !opaqueAnswer(answer)) return known;
    return possibleArguments(construction, held);
  });
}

/** Only an unread call or comma answer lacks the selected-data proof of an explicit literal return. */
function opaqueAnswer(answer: Expression): boolean {
  const value = unwrapped(answer);
  return (
    isCallExpression(value) ||
    (isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.CommaToken)
  );
}

/** An unread explicit return retains original actual holders without proving a result or execution. */
function possibleArguments(construction: Construction, held: Hold): readonly HeldImport[] {
  const { call, scene, selected } = construction;
  const shifted = shiftedContext(scene, selected.length);
  const contained = containedContext(shifted);
  const contexts = contained === shifted ? [shifted] : [shifted, contained];
  return (call.arguments ?? []).flatMap((argument) => {
    const value = isSpreadElement(argument) ? argument.expression : argument;
    return contexts.flatMap((context) => held(value, [], returnedContext(context)));
  });
}

/**
 * The keys a query of a construction at `node` reads by, past the paths the bounded walk keeps of
 * it; none where the walk has read it by these already.
 */
function followedBy(
  node: Node,
  path: readonly string[],
  scene: Scene,
): readonly string[] | undefined {
  const asked = originQuery(path, scene);
  const followed = scene.get(node) ?? new Set<string>();
  if (followed.has(asked) || followed.has(originQuery([], scene))) return undefined;
  const by = followed.size < LIMIT.paths ? path : [];
  followed.add(originQuery(by, scene));
  scene.set(node, followed);
  return by;
}

/**
 * What a construction's instance holds of its fields (`heldInstanceFields`), and, of a constructor
 * another module declares, what its fields and the arguments it keeps hold there
 * (`constructedFields`): of the target, and of what a `.bind` the reader does not follow may
 * construct (`possible`) too.
 */
function heldConstructed(
  construction: Constructed,
  by: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const { possible } = construction;
  const made =
    possible === undefined ? [construction] : [construction, { ...construction, target: possible }];
  return made.flatMap((each) => {
    const fields = heldInstanceFields(each, by, scene, held);
    const imported = held(each.target, [], scene)
      .filter((origin) => origin.local !== true)
      .map((origin): HeldImport => {
        return {
          ...origin,
          constructedFields: by,
          construction: construction.call,
          ...(scene.awaitedAt !== undefined && { awaitedAt: scene.awaitedAt }),
          ...(scene.elements === true && { returnedElements: true as const }),
        };
      });
    return [...fields, ...imported];
  });
}

/** Each actual NewExpression has the same bounded query identities as the existing source-return walk. */
export function heldByConstruction(
  call: NewExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const by = followedBy(call, path, scene);
  if (by === undefined) return [];
  return followedWithin(call, () => constructed(call, { by, path }, scene, held));
}

/** What the construction `call` answers of the keys `by` reads off it, as `path` was asked (`heldByConstruction`). */
function constructed(
  call: NewExpression,
  { by, path }: { readonly by: readonly string[]; readonly path: readonly string[] },
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const construction = constructionOf(call) ?? {
    call,
    target: call.expression,
    args: call.arguments ?? [],
  };
  const returned =
    construction.bound === undefined
      ? constructors(call.expression).flatMap((fn) =>
          constructorOrigins(fn, { call, path: by, selected: path, scene }, held),
        )
      : boundReturns(construction, by, scene, held);
  const rebound =
    construction.rebound === undefined ? [] : reboundReturns(construction, by, scene, held);
  return [...returned, ...rebound, ...heldConstructed(construction, by, scene, held)].map(
    (each): HeldImport => {
      return {
        ...each,
        fromCall: true,
      };
    },
  );
}

/**
 * What the constructors a bound target runs answer, where they answer explicitly: their own answers,
 * and every argument the construction hands — the bound ones among them — whole and kept, as the
 * reader does not map what a binding prepends to the formals it fills.
 */
function boundReturns(
  construction: Constructed,
  by: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  return constructors(construction.target).flatMap((fn) => {
    const answers = callableAnswers(fn);
    if (answers.length === 0) return [];
    return [
      ...answers.flatMap((answer) => held(answer, by, returnedContext(scene))),
      ...wholeArguments(construction, by, scene, held),
    ];
  });
}

/**
 * What the constructors `target` may name answer explicitly: a function's `return`s, a class's
 * constructor's.
 */
export function constructorAnswers(target: Expression): readonly Expression[] {
  return constructors(target).flatMap((fn) => callableAnswers(fn));
}

/**
 * What a target a `.bind` the reader does not follow constructs may be: what the function its
 * innermost `.bind` is read off answers explicitly (`possible`), and every argument whole.
 */
function reboundReturns(
  construction: Constructed,
  by: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const { possible } = construction;
  const answers = possible === undefined ? [] : constructorAnswers(possible);
  return [
    ...answers.flatMap((answer) => held(answer, by, returnedContext(scene))),
    ...wholeArguments(construction, by, scene, held),
  ];
}

/**
 * Every argument `construction` hands (`handedArguments`), whole and kept: what an instance may
 * keep where the reader cannot tell which — of a `.bind` it does not follow, any.
 */
function wholeArguments(
  construction: Constructed,
  by: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const context = returnedContext(containedContext(shiftedContext(scene, by.length)));
  return handedArguments(construction).flatMap((each) =>
    held(each, [], context).map((origin): HeldImport => ({ ...origin, kept: true })),
  );
}

/**
 * What a constructor's own answer `answer` is of the arguments a native construction hands: the
 * list's elements its formals select, as a call's are, where the code shows them; and where it
 * does not, the list whole.
 */
function reflectedReturns(
  fn: Node,
  answer: Expression,
  reflected: { readonly construction: Constructed; readonly by: readonly string[] },
  scene: Scene,
): readonly {
  readonly value: Expression;
  readonly path: readonly string[];
  readonly scene: Scene;
  readonly kept?: true;
}[] {
  const { construction, by } = reflected;
  const { call, args, list } = construction;
  if (args === undefined || isNewExpression(call))
    return list === undefined
      ? []
      : [{ value: list, path: [], scene: containedContext(shiftedContext(scene, by.length)) }];
  return returnedArguments(
    fn,
    answer,
    { call, borrowed: false, given: args },
    { path: by, kept: true },
  ).map(({ value, path: prefix, consumed = 0, contained, kept }) => {
    const selected = shiftedContext(scene, consumed, prefix.length);
    const context = contained === true ? containedContext(selected) : selected;
    return {
      value,
      path: [...prefix, ...by.slice(consumed)],
      scene: context,
      ...(kept === true && { kept }),
    };
  });
}

/**
 * A native `Reflect.construct(target, list, newTarget)` of what the code shows (`constructionOf`):
 * what a `new` of the target holds — what its constructors answer, of their own code and of the
 * formals the list's elements fill, its fields and the arguments they keep, the list's elements
 * where the code shows them, and the list whole where it does not. None of another call, nor of the
 * native `Proxy`, whose own reader keeps its target.
 */
export function heldByReflectedConstruction(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  const construction = constructionOf(call);
  if (construction === undefined || framedNativeConstructor(construction.target, PROXIES))
    return undefined;
  // Keyed by the callee: what reads the call as a call answers it apart.
  const by = followedBy(call.expression, path, scene);
  if (by === undefined) return [];
  return followedWithin(call, () => followedReflection(construction, by, scene, held));
}

/** What the native construction `construction` answers of the keys `by` reads off it (`heldByReflectedConstruction`). */
function followedReflection(
  construction: Constructed,
  by: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (construction.bound !== undefined || construction.rebound !== undefined)
    return [
      ...(construction.bound === undefined
        ? reboundReturns(construction, by, scene, held)
        : boundReturns(construction, by, scene, held)),
      ...heldConstructed(construction, by, scene, held),
    ].map((each): HeldImport => ({ ...each, fromCall: true }));
  const returned = constructors(construction.target).flatMap((fn) => {
    return callableAnswers(fn).flatMap((answer) => {
      return [
        ...held(answer, by, returnedContext(scene)),
        ...reflectedReturns(fn, answer, { construction, by }, scene).flatMap((each) => {
          const found = held(each.value, each.path, returnedContext(each.scene));
          // What a construction it answers keeps, a call of a member of the instance may answer.
          return each.kept === true
            ? found.map((origin) => ({ ...origin, kept: true as const }))
            : found;
        }),
      ];
    });
  });
  return [...returned, ...heldConstructed(construction, by, scene, held)].map(
    (each): HeldImport => ({ ...each, fromCall: true }),
  );
}
