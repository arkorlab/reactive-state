import {
  type CallExpression,
  type BinaryExpression,
  type Expression,
  type Identifier,
  type Node,
  type ObjectLiteralElementLike,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isComputedPropertyName,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isStringLiteral,
  isPropertyAccessExpression,
  isTypeNode,
  isVariableDeclaration,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { readsCodeGlobal, useOf } from './code-globals.ts';
import { eventPromiseExecutorInputs, eventThenableInputs } from './event-promise-executors.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedPossibleSubclassChain } from './framed-constructors.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import {
  framedQuietInputs,
  framedQuietPrimitive,
  framedQuietSource,
} from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { allRejectionInputs } from './multipart-all-rejections.ts';
import { anyRejectionInputs } from './multipart-any-rejections.ts';
import { quietObjectKeysRead } from './multipart-assigned-options.ts';
import {
  multipartPromiseCandidates,
  tryProjectionOverflow,
} from './multipart-promise-candidates.ts';
import { continuationForwarded } from './multipart-promise-forward.ts';
import { raceFulfillmentInputs } from './multipart-race-inputs.ts';
import { forwardedRejectionArguments } from './multipart-rejection-arguments.ts';
import { withResolversInputs, withResolversRejections } from './multipart-with-resolvers.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import type { Keys } from './write-declarations.ts';
import { nativePairArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

/** Awaited FormData retains its multipart identity through unchanged native resolve. */
const POSSIBLE_LIMIT = { inputs: 2048 } as const;
const FORM_DATA: ReadonlySet<string> = new Set(['FormData']);
const UNDEFINED: ReadonlySet<string> = new Set(['undefined']);
const OBJECTS: ReadonlySet<string> = new Set(['Object']);
const PROMISES: ReadonlySet<string> = new Set(['Promise']);
const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);
const TRIES: ReadonlySet<string> = new Set(['Promise.try']);
const REJECTS: ReadonlySet<string> = new Set(['Promise.reject']);
const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);
const LIMIT = { bindings: 32 } as const;

/** An awaited fresh native FormData keeps its identity when its then lookup is unchanged. */
export function awaitedFormData(awaited: Expression): boolean {
  if (!isAwaitExpression(awaited) || exposedGlobalHolder(awaited)) return false;
  const result = awaitedSource(awaited);
  if (result === undefined) return false;
  const source = result.value;
  if (!isNewExpression(source) || !emptyFormData(source)) return false;
  if (!framedNativeConstructor(source.expression, FORM_DATA)) return false;
  return (
    unchangedNativeBind(source.expression, awaited, FORM_DATA) &&
    unchangedNativeBind(source.expression, awaited, OBJECTS, quietObjectKeysRead) &&
    unchangedNativeBind(source.expression, awaited, PROMISES, (name) =>
      quietResolvedRead(name, result.resolves),
    )
  );
}

interface PossibleInput {
  readonly value: Expression;
  readonly uncertain: boolean;
  readonly keys?: Keys;
  readonly rejection?: boolean;
}

type RejectionThrows = (value: Expression) => readonly Expression[] | undefined;

/** Exposed or assigned saved Promises can still answer a source-written FormData. */
export function possibleAwaitedFormData(awaited: Expression, thrown?: RejectionThrows): boolean {
  return possibleAwaitedValue(awaited, possibleNativeFormData, thrown);
}

/** Source-visible Promise inputs may be interpreted by another conservative fulfillment proof. */
export function possibleAwaitedValue(
  awaited: Expression,
  possible: (value: Expression, uncertain: boolean) => boolean,
  thrown?: RejectionThrows,
): boolean {
  if (!isAwaitExpression(awaited)) return false;
  return possiblePromiseValue(awaited.expression, possible, thrown);
}

/** Source-visible Promise values and their possible fulfillment inputs. */
export function possiblePromiseValue(
  expression: Expression,
  possible: (value: Expression, uncertain: boolean) => boolean,
  thrown?: RejectionThrows,
  selected?: Keys,
): boolean {
  const pending: PossibleInput[] = [
    { value: unwrapped(expression), uncertain: false, keys: selected ?? [] },
  ];
  const seen = new Map<Expression, Set<string>>();
  let examined = 0;
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const value = unwrapped(item.value);
    if (visitedInput(seen, value, item)) continue;
    examined += 1;
    if (examined > POSSIBLE_LIMIT.inputs) return true;
    if (inspectInput(item, pending, possible, thrown)) return true;
  }
  return false;
}

/** One possible input preserves its selected path and rejection context. */
function inspectInput(
  item: PossibleInput,
  pending: PossibleInput[],
  possible: (value: Expression, uncertain: boolean) => boolean,
  thrown: RejectionThrows | undefined,
): boolean {
  const value = unwrapped(item.value);
  if (tryInputOverflow(value)) return true;
  const uncertain =
    item.uncertain ||
    framedQuietSource(value, (name) => isVoidExpression(useOf(name).parent)) === undefined;
  const keys = item.keys ?? [];
  if (item.rejection !== true) {
    if (keys.length === 0 && possible(value, uncertain)) return true;
    if (keys.length > 0) {
      pending.push(...selectedInputs(value, keys));
      if (isCallExpression(value) && selectedForwardInputs(value, keys, pending)) return true;
    }
  }
  if (enqueueBatchInputs(value, item, pending)) return true;
  const sources =
    item.rejection === true
      ? rejectionInputs(value, uncertain, thrown)
      : possiblePromiseInputs(value, uncertain);
  if (sources === undefined) return true;
  for (const next of sources) pending.push({ ...next, keys: [...(next.keys ?? []), ...keys] });
  return false;
}

/** Native Promise.try's projected answers have an independent bounded work limit. */
function tryInputOverflow(value: Expression): boolean {
  return isCallExpression(value) && tryProjectionOverflow(value);
}

/** Preserve aggregate rejection slots and source-written race/any fulfillment inputs. */
function enqueueBatchInputs(
  value: Expression,
  item: PossibleInput,
  pending: PossibleInput[],
): boolean {
  return item.rejection === true
    ? enqueueAnyRejections(value, item, pending)
    : enqueueRaceInputs(value, item, pending);
}

/** A native race or any may fulfill from any source-known iterable element. */
function enqueueRaceInputs(
  value: Expression,
  item: PossibleInput,
  pending: PossibleInput[],
): boolean {
  const sources = raceFulfillmentInputs(value);
  if (sources === undefined) return true;
  pending.push(...sources.map((source) => raceInput(source, item.keys ?? [])));
  return false;
}

/** Race inputs keep the member path read after their fulfillment. */
function raceInput(value: Expression, keys: Keys): PossibleInput {
  return { value, uncertain: true, keys };
}

/** Forward a selected AggregateError member, failing closed when its traversal is too large. */
function enqueueAnyRejections(
  value: Expression,
  item: PossibleInput,
  pending: PossibleInput[],
): boolean {
  if (item.rejection !== true || !isCallExpression(value)) return false;
  const keys = item.keys ?? [];
  const sources = anyRejectionInputs(value, keys);
  if (sources === undefined) return true;
  pending.push(...sources.map((source) => anyRejectedInput(source, keys.slice(2))));
  return false;
}

/** The selected input promise rejects with the remaining reason member path. */
function anyRejectedInput(value: Expression, keys: Keys): PossibleInput {
  return { value, uncertain: true, rejection: true, keys };
}

/** Selected continuation answers retain receiver inputs or fail closed on the bound. */
function selectedForwardInputs(
  value: CallExpression,
  keys: Keys,
  pending: PossibleInput[],
): boolean {
  const forwarded = continuationForwarded(value, keys);
  if (forwarded.some((source) => source.overflow === true)) return true;
  for (const source of forwarded) pending.push(forwardedInput(source));
  return false;
}

/** Distinct paths and uncertainty states cannot share a visited result. */
function visitedInput(
  seen: Map<Expression, Set<string>>,
  value: Expression,
  item: PossibleInput,
): boolean {
  const key = JSON.stringify([item.keys ?? [], item.uncertain, item.rejection ?? false]);
  const known = seen.get(value) ?? new Set<string>();
  if (known.has(key)) return true;
  known.add(key);
  seen.set(value, known);
  return false;
}

/** A written selected source retains its original member path. */
function selectedInputs(value: Expression, keys: Keys): readonly PossibleInput[] {
  return receiverSources(value, keys).flatMap((selected) =>
    selected !== value && isExpression(selected) ? [{ value: selected, uncertain: true }] : [],
  );
}

/** Native reject and executor reject inputs are possible rejection handler arguments. */
function rejectionInputs(
  value: Expression,
  uncertain: boolean,
  thrown: RejectionThrows | undefined,
): readonly PossibleInput[] | undefined {
  const found: PossibleInput[] = withResolversRejections(value).map((source) =>
    rejectedInput(source),
  );
  found.push(...eventThenableInputs(value, 1).map((source) => rejectedInput(source)));
  if (isCallExpression(value)) {
    const batch = allRejectionInputs(value);
    if (batch === undefined) return undefined;
    found.push(...batch.map((input) => anyRejectedInput(input, [])));
    const rejected = nativePrefixArguments(value, REJECTS, 1)?.[0];
    if (rejected !== undefined) found.push({ value: rejected, uncertain: true });
    const forwarded = forwardedRejectionArguments(value);
    if (forwarded === undefined) return undefined;
    found.push(...forwarded.map((source) => rejectedInput(source)));
  }
  if (isNewExpression(value))
    found.push(...eventPromiseExecutorInputs(value, 1).map((source) => rejectedInput(source)));
  const throws = thrown?.(value) ?? (thrown === undefined ? [] : undefined);
  if (throws === undefined) return undefined;
  found.push(...throws.map((source) => rejectedInput(source)));
  return [
    ...found,
    ...possiblePromiseInputs(value, uncertain).map((source) => ({ ...source, rejection: true })),
  ];
}

/** An executor rejection is a possible handler input. */
function rejectedInput(value: Expression): PossibleInput {
  return { value, uncertain: true };
}

/** Possible whole writes and original sources preserve immutable input when later exposed. */
function possiblePromiseInputs(value: Expression, uncertain: boolean): readonly PossibleInput[] {
  const resolved = withResolversInputs(value).map((source) => ({ value: source, uncertain: true }));
  const thenable = eventThenableInputs(value).map((source) => ({ value: source, uncertain: true }));
  return [...resolved, ...thenable, ...ordinaryPromiseInputs(value, uncertain)];
}

/** Other inputs remain possible beside withResolvers' own settled value. */
function ordinaryPromiseInputs(value: Expression, uncertain: boolean): readonly PossibleInput[] {
  if (isIdentifier(value)) {
    const found: PossibleInput[] = [];
    const selected = frameBindingOf(value);
    const binding = selected?.binding;
    if (selected !== undefined && binding !== undefined && isVariableDeclaration(binding)) {
      const initial = binding.initializer;
      if (initial !== undefined)
        found.push(...possibleSelectedInputs(initial, selected.keys, uncertain));
    }
    for (const assigned of framedAssignedSources(value))
      found.push(...possibleSelectedInputs(assigned.value, assigned.keys, true));
    return found;
  }
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const selected = membersOff(value, []);
    return receiverSources(selected.of, selected.keys)
      .filter(isExpression)
      .map((source) => ({ value: source, uncertain: true }));
  }
  if (isConditionalExpression(value)) {
    return [value.whenTrue, value.whenFalse].map((source) => ({ value: source, uncertain: true }));
  }
  if (isBinaryExpression(value)) return possibleBinaryInputs(value);
  if (isAwaitExpression(value)) return [{ value: value.expression, uncertain: true }];
  if (isNewExpression(value)) {
    return eventPromiseExecutorInputs(value).map((source) => ({ value: source, uncertain: true }));
  }
  return possibleCallInputs(value, uncertain);
}

/** Comma and assignment keep the right value; short-circuit forms may keep either. */
function possibleBinaryInputs(value: BinaryExpression): readonly PossibleInput[] {
  if (
    value.operatorToken.kind === SyntaxKind.CommaToken ||
    value.operatorToken.kind === SyntaxKind.EqualsToken
  )
    return [{ value: value.right, uncertain: true }];
  if (
    ![
      SyntaxKind.AmpersandAmpersandEqualsToken,
      SyntaxKind.AmpersandAmpersandToken,
      SyntaxKind.BarBarEqualsToken,
      SyntaxKind.BarBarToken,
      SyntaxKind.QuestionQuestionEqualsToken,
      SyntaxKind.QuestionQuestionToken,
    ].includes(value.operatorToken.kind)
  )
    return [];
  return [value.left, value.right].map((source) => ({ value: source, uncertain: true }));
}

/** Native continuation and batch answers are possible inputs, not proven results. */
function possibleCallInputs(value: Expression, uncertain: boolean): readonly PossibleInput[] {
  if (!isCallExpression(value)) return [];
  const forwarded = continuationForwarded(value).map((source) => forwardedInput(source));
  const unknown = unknownTryInputs(value);
  const candidates = multipartPromiseCandidates(value);
  if (candidates.length > 0)
    return [
      ...forwarded,
      ...unknown,
      ...candidates.map((source) => ({ value: source, uncertain: true })),
    ];
  if (!framedNativeConstructor(value.expression, RESOLVES)) {
    const wrapped = nativePrefixArguments(value, RESOLVES, 1)?.[0];
    return wrapped === undefined
      ? [...forwarded, ...unknown]
      : [...forwarded, ...unknown, { value: wrapped, uncertain: true }];
  }
  const prefix = framedArgumentPrefix(value, value.arguments, 1);
  const values = [...prefix.values, ...(prefix.alternatives ?? [])];
  return [
    ...forwarded,
    ...values.map((first) => {
      return {
        value: first,
        uncertain:
          uncertain ||
          prefix.unknown ||
          value.arguments.length !== 1 ||
          first !== value.arguments[0],
      };
    }),
    ...(prefix.unknown ? possibleSpreadInputs(value.arguments) : []),
  ];
}

/** An unknown callback-argument spread can supply any source-written element. */
function unknownTryInputs(call: CallExpression): readonly PossibleInput[] {
  if (
    !framedNativeConstructor(call.expression, TRIES) ||
    nativePrefixArguments(call, TRIES, Infinity) !== undefined
  )
    return [];
  return call.arguments.map((argument) => {
    return isSpreadElement(argument)
      ? { value: argument.expression, uncertain: true, keys: [undefined] }
      : { value: argument, uncertain: true };
  });
}

/** An unresolved spread may be empty or supply its source-written first element. */
function possibleSpreadInputs(given: readonly Expression[]): readonly PossibleInput[] {
  return given.map((argument) => {
    return isSpreadElement(argument)
      ? { value: argument.expression, uncertain: true, keys: ['0'] }
      : { value: argument, uncertain: true };
  });
}

/** Forwarded callback members are possible fulfillment values. */
function forwardedInput(source: ReturnType<typeof continuationForwarded>[number]): PossibleInput {
  return { ...source, uncertain: true };
}

/** Written destructuring paths retain their selected original values. */
function possibleSelectedInputs(
  value: Expression,
  keys: Keys,
  uncertain: boolean,
): readonly PossibleInput[] {
  const values = keys.length === 0 ? [value] : receiverSources(value, keys).filter(isExpression);
  return values.map((source) => ({ value: source, uncertain }));
}

/** A source-known native construction or subclass may still yield FormData after await. */
function possibleNativeFormData(value: Expression, uncertain: boolean): boolean {
  if (isNewExpression(value)) {
    if (possibleSubclassTarget(value.expression)) return true;
    return (
      (uncertain || !emptyFormData(value)) && framedNativeConstructor(value.expression, FORM_DATA)
    );
  }
  if (!isCallExpression(value)) return false;
  const target = nativePairArguments(value, CONSTRUCTS)?.[0];
  return (
    target !== undefined &&
    (framedNativeConstructor(target, FORM_DATA) || possibleSubclassTarget(target))
  );
}

/** Bound native or subclass constructors retain their possible original FormData heritage. */
function possibleSubclassTarget(value: Expression): boolean {
  const pending = [value];
  const seen = new Set<Expression>();
  while (pending.length > 0 && seen.size < LIMIT.bindings) {
    const source = pending.pop();
    if (source === undefined) break;
    if (seen.has(source)) continue;
    seen.add(source);
    if (framedPossibleSubclassChain(source, FORM_DATA) !== undefined) return true;
    const bound = boundCallOf({ expression: source });
    if (bound === undefined) continue;
    if (framedNativeConstructor(bound.source, FORM_DATA)) return true;
    pending.push(bound.source);
  }
  return pending.length > 0;
}

/** A native FormData call without a form also accepts an explicit global undefined. */
function emptyFormData(
  value: Expression & { readonly arguments?: readonly Expression[] },
): boolean {
  const given = value.arguments ?? [];
  if (given.length === 0) return true;
  const first = given[0];
  if (first === undefined || given.length !== 1) return false;
  const valueOfArgument = unwrapped(first);
  return (
    framedNativeConstructor(valueOfArgument, UNDEFINED) ||
    (isVoidExpression(valueOfArgument) && framedQuietPrimitive(valueOfArgument.expression))
  );
}

/** An awaited plain native options object retains its written body without thenable assimilation. */
export function awaitedRequestOptions(awaited: Expression): Expression | undefined {
  if (!isAwaitExpression(awaited) || exposedGlobalHolder(awaited)) return undefined;
  const resolved = awaitedSource(awaited);
  const source = resolved === undefined ? undefined : framedQuietSource(resolved.value);
  if (
    source === undefined ||
    !isObjectLiteralExpression(source) ||
    !source.properties.every((property) => quietOptionField(property)) ||
    !framedQuietInputs([source], FORM_DATA) ||
    !unchangedNativeBind(source, awaited, FORM_DATA) ||
    !unchangedNativeBind(source, awaited, OBJECTS, quietObjectKeysRead) ||
    !unchangedNativeBind(source, awaited, PROMISES, (name) =>
      quietResolvedRead(name, resolved?.resolves ?? []),
    )
  )
    return undefined;
  return source;
}

/** Only literal own data names and an unexposed selected body preserve assimilation. */
function quietOptionField(property: ObjectLiteralElementLike): boolean {
  if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) return false;
  const name = isComputedPropertyName(property.name)
    ? unwrapped(property.name.expression)
    : property.name;
  if (!isIdentifier(name) && !isStringLiteral(name) && !isNoSubstitutionTemplateLiteral(name))
    return false;
  if (isComputedPropertyName(property.name) && isIdentifier(name)) return false;
  if (name.text === '__proto__') return false;
  const value = isPropertyAssignment(property) ? property.initializer : name;
  if (name.text === 'then') return framedQuietPrimitive(value);
  return name.text !== 'body' || framedQuietSource(value) !== undefined;
}

/** Fixed native resolves and their unexposed immutable aliases retain their original input. */
function awaitedSource(
  awaited: Expression & { readonly expression: Expression },
): { readonly value: Expression; readonly resolves: readonly CallExpression[] } | undefined {
  let source = unwrapped(awaited.expression);
  const seen = new Set<Expression>();
  const resolves: CallExpression[] = [];
  while (!seen.has(source)) {
    seen.add(source);
    const fixed = framedQuietSource(source, (name) => isVoidExpression(useOf(name).parent));
    if (fixed === undefined) return undefined;
    source = unwrapped(fixed);
    if (!isCallExpression(source)) return { value: source, resolves };
    if (!framedNativeConstructor(source.expression, RESOLVES) || source.arguments.length !== 1)
      return undefined;
    const first = source.arguments[0];
    if (first === undefined) return undefined;
    resolves.push(source);
    source = unwrapped(first);
  }
  return undefined;
}

/** A recorded original resolve is part of this await rather than an external Promise exposure. */
function quietResolvedRead(name: Identifier, resolves: readonly CallExpression[]): boolean {
  const { at, parent } = useOf(name);
  if (isPropertyAccessExpression(parent) && parent.expression === at) {
    const call = parent.parent;
    if (isCallExpression(call) && resolves.includes(call) && call.expression === parent)
      return true;
  }
  return quietResolveRead(name);
}

/** A proven original resolve of one primitive cannot alter a later then lookup. */
function quietResolveRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (!isPropertyAccessExpression(parent) || parent.expression !== at) return false;
  if (!framedNativeConstructor(parent, RESOLVES)) return false;
  const call = parent.parent;
  if (!isCallExpression(call) || call.expression !== parent || call.arguments.length !== 1)
    return false;
  const argument = call.arguments[0];
  return (
    argument !== undefined &&
    framedQuietPrimitive(argument) &&
    unchangedNativeBind(parent, call, PROMISES)
  );
}

/** Global holder escapes can replace native constructors and then members. */
function exposedGlobalHolder(node: Node): boolean {
  const pending: Node[] = [node.getSourceFile()];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (isTypeNode(value)) continue;
    if (
      isIdentifier(value) &&
      ['global', 'globalThis', 'self', 'window'].includes(value.text) &&
      readsCodeGlobal(value)
    )
      return true;
    value.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}
