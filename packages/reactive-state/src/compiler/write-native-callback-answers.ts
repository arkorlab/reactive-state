import {
  type Expression,
  factory,
  type CallExpression,
  isArrowFunction,
  isCallExpression,
  isIdentifier,
  isOmittedExpression,
  isNewExpression,
  isTaggedTemplateExpression,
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
import type { AnswerContext } from './write-recursive-answers.ts';
import { reviverKeepsFormal } from './write-reviver-answers.ts';

/** Default selection only needs the native index's defined numeric shape. */
const INDEX = factory.createNumericLiteral('0', TokenFlags.None);
const GROUP_BY = new Set(['Map.groupBy']);
const FRESH = { reached: 'none', sources: [] } as const;
const UNREAD = { reached: 'formal', sources: [] } as const;

type Capture = (fn: Node, context: AnswerContext) => boolean;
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
  { deep, receiver }: Source,
  callees: Callees,
  captures: Capture,
): Answer | undefined {
  if (isCallExpression(node) || isTaggedTemplateExpression(node)) {
    const callee = isCallExpression(node) ? node.expression : node.tag;
    if (callees.nativePathOf(callee) === 'JSON.parse') {
      return reviverKeepsFormal(node, deep, receiver, captures) ? UNREAD : FRESH;
    }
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
    if (captures(fn, { receiver: lexical, defaults: keyDefaults(fn, elements) })) return UNREAD;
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
    const bindings = metadataArguments(
      fn,
      [entry === 'unknown' ? undefined : entry, INDEX],
      new Map(),
    );
    const selected = metadataDefaults(fn, bindings, {
      nativeArguments: entry === 'unknown' ? [entry, INDEX] : undefined,
      provesMembers: (read, literal) => read === literal || accessorLiteralArgument(read),
    });
    for (const value of selected) defaults.add(value);
  }
  return [...defaults];
}
