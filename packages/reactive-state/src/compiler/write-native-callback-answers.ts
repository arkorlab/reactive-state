import {
  type Expression,
  factory,
  type CallExpression,
  isArrowFunction,
  isCallExpression,
  isIdentifier,
  isOmittedExpression,
  isNewExpression,
  type Node,
  TokenFlags,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { thisOwner } from './class-member-entries.ts';
import { framedAppliedPrefix, framedArgumentPrefix } from './framed-keys.ts';
import { nativeMapGrouping } from './framed-map-grouped-results.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { constantInitializer } from './framed-sources.ts';
import { metadataArguments, metadataParameters } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { constantValue } from './numbers.ts';
import { groupingCallbackThrows, nonIterableWritten } from './throw-collections.ts';
import type { Callees } from './write-handed-formals.ts';
import { elementSource, type Source } from './write-origin-values.ts';
import { type ContinuationReads, promiseContinuationAnswers } from './write-promise-answers.ts';
import type { AnswerContext, Reached } from './write-recursive-answers.ts';
import { reducerAnswers } from './write-reducer-answers.ts';
import { reviverKeepsFormal } from './write-reviver-answers.ts';

/** Default selection only needs the native index's defined numeric shape. */
const INDEX = factory.createNumericLiteral('0', TokenFlags.None);
const GROUP_BY = new Set(['Map.groupBy']);
const FRESH = { reached: 'none', sources: [] } as const;
const UNREAD = { reached: 'formal', sources: [] } as const;

type Capture = (fn: Node, context: AnswerContext, value?: Expression) => Reached;
interface Answer {
  readonly reached: 'formal' | 'none';
  readonly sources: readonly Source[];
}
interface SelectorRead {
  readonly callees: Callees;
  readonly receiver: Source['receiver'];
  readonly captures: Capture;
}

/** Native callbacks can contribute captured return values to an allocation made by the language. */
export function nativeCallbackAnswers(
  node: Expression,
  source: Source,
  callees: Callees,
  reads: ContinuationReads,
): Answer | undefined {
  const { deep, receiver } = source;
  const { captures } = reads;
  const continued = promiseContinuationAnswers(node, source, callees, reads);
  if (continued !== undefined) return continued;
  const parsed = reviverKeepsFormal(
    node,
    source,
    callees.nativePathOf,
    (fn, context) => captures(fn, context) === 'formal',
  );
  if (parsed !== undefined) return parsed ? UNREAD : FRESH;
  if (isCallExpression(node)) {
    const reduced = reducerAnswers(node, source, callees, captures);
    if (reduced !== undefined) return reduced;
  }
  if (!isCallExpression(node) && !isNewExpression(node)) return undefined;
  const call = node;
  const invocation =
    framedNativeArguments(call, GROUP_BY) ??
    (nativeMapGrouping(call.expression)
      ? { args: call.arguments, constructed: isNewExpression(call) }
      : undefined);
  if (invocation === undefined) return undefined;
  if (!deep || !isCallExpression(call) || invocation.constructed) return FRESH;
  if (invocation.args === undefined) return UNREAD;
  return groupedMembers(call, invocation.args, { callees, receiver, captures });
}

/** The new map retains the iterated values and the keys returned by its selector. */
function groupedMembers(
  call: CallExpression,
  argumentsOf: readonly Expression[],
  { callees, receiver, captures }: SelectorRead,
): Answer {
  const args = framedArgumentPrefix(call, argumentsOf, 2);
  if (args.unknown || args.alternatives !== undefined) return UNREAD;
  const [input, key] = args.values;
  if (
    input === undefined ||
    key === undefined ||
    groupingCallbackThrows('Map.groupBy', args.values, constantInitializer) ||
    nonIterableWritten(input, constantInitializer)
  )
    return FRESH;
  const entries = framedAppliedPrefix(call, input, Infinity);
  const elements =
    entries.unknown || entries.alternatives !== undefined ? undefined : entries.values;
  if (elements?.length === 0 || constantValue(input, constantInitializer) === '') return FRESH;
  const selectors = callees.functionsOf(key, []);
  if (selectors.unread || selectors.functions.length === 0) return UNREAD;
  for (const fn of selectors.functions) {
    if (!isAnswering(fn)) return UNREAD;
    const lexical = isArrowFunction(fn) && thisOwner(fn) === thisOwner(call) ? receiver : undefined;
    if (captures(fn, { receiver: lexical, defaults: keyDefaults(fn, elements) }) === 'formal')
      return UNREAD;
  }
  return { reached: 'none', sources: [elementSource(input)] };
}

/** Each callback receives the element and a defined numeric index. Later parameters are omitted. */
function keyDefaults(
  fn: Answering,
  elements: readonly Expression[] | undefined,
): readonly Expression[] {
  const parameters = metadataParameters(fn);
  if (
    parameters.every(
      (parameter) => parameter.initializer === undefined && isIdentifier(parameter.name),
    )
  )
    return [];
  const defaults = new Set<Expression>();
  const items = elements ?? (['unknown'] as const);
  for (const element of items) {
    const entry = element !== 'unknown' && isOmittedExpression(element) ? undefined : element;
    const bindings = metadataArguments(fn, [entry, INDEX], new Map());
    const selected = metadataDefaults(fn, bindings, {
      provesMembers: (read, literal) => read === literal || accessorLiteralArgument(read),
    });
    for (const value of selected) defaults.add(value);
  }
  return [...defaults];
}
