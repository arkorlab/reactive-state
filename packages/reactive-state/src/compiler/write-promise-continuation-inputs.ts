import {
  type CallExpression,
  type Expression,
  isArrowFunction,
  isCallExpression,
  isFunctionExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import {
  awaitedContext,
  callableAnswers,
  containedContext,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { nativeContinuationChain } from './write-promise-continuation-chain.ts';
import { constructedRejections } from './write-promise-executor-rejections.ts';
import { handlerRejectionInputs } from './write-promise-handler-rejections.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { returnedArguments } from './write-return-arguments.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const PROMISE = new Set(['Promise']);
const RESOLVE = new Set(['Promise.resolve']);
const REJECT = new Set(['Promise.reject']);
const MAX_CHAIN = 2048;

/** An awaited native continuation projects a handler formal to its original settlement input. */
export function heldByNativeContinuationInput(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return [];
  const name = frameMemberName(method);
  if (name !== 'then' && name !== 'catch') return [];
  const settlement = continuationInput(method.expression, call, name);
  const extra = [
    ...handlerRejectionInputs(method.expression, call, rejectionHop),
    ...constructedRejections(method.expression),
  ];
  const inputs = settlement === undefined ? [] : [settlement];
  for (const input of extra)
    inputs.push({ input, index: name === 'then' ? 1 : 0, fulfilled: false });
  const origins: HeldImport[] = [];
  for (const { input, index, fulfilled } of inputs)
    origins.push(...projectedHandler({ call, path, scene, held, input, index, fulfilled }));
  return origins;
}

/** Project each original settlement through the original handler's formal binding. */
interface HandlerSelection {
  readonly call: CallExpression;
  readonly path: readonly string[];
  readonly scene: Scene;
  readonly held: Hold;
  readonly input: Expression;
  readonly index: number;
  readonly fulfilled: boolean;
}

function projectedHandler(selection: HandlerSelection): readonly HeldImport[] {
  const { call, index } = selection;
  return nativeArgumentAt(call, call.arguments, index).flatMap((handler) =>
    handlerOrigins(handler, selection),
  );
}

function handlerOrigins(handler: Expression, selection: HandlerSelection): readonly HeldImport[] {
  const { call, path, scene, held, input, fulfilled } = selection;
  const sources = functionSources(handler);
  const direct = sources.functions.flatMap((fn) => {
    return callableAnswers(fn, true).flatMap((answer) => {
      return returnedArguments(
        fn,
        answer,
        { call, borrowed: false, given: [input] },
        { path },
      ).flatMap(({ value, path: selected, consumed = 0, contained }) => {
        const shifted = shiftedContext(scene, consumed, selected.length);
        const context = returnedContext(contained === true ? containedContext(shifted) : shifted);
        const adopted =
          fulfilled && value === input
            ? awaitedContext(context, [...new Set([0, ...(context.awaitedAt ?? [])])])
            : context;
        return held(value, [...selected, ...path.slice(consumed)], adopted);
      });
    });
  });
  const imported = sources.imports.map((each): HeldImport => {
    return {
      ...each,
      returned: path,
      returnCall: { call, borrowed: false, given: [input] },
      ...((scene.awaitedAt?.length ?? 0) > 0 && { awaitedAt: scene.awaitedAt }),
    };
  });
  return [...direct, ...imported].map((each): HeldImport => ({ ...each, fromCall: true }));
}

/** The original native settlement or continuation and its selected callback argument. */
function continuationInput(
  expression: Expression,
  call: CallExpression,
  name: 'then' | 'catch',
): { readonly input: Expression; readonly index: number; readonly fulfilled: boolean } | undefined {
  const source = framedQuietSource(expression, undefined, call.end);
  if (source === undefined || !isCallExpression(source)) return undefined;
  const chain = nativeContinuationChain(source, call);
  if (!chain && !unchangedNativeBind(source.expression, call, PROMISE)) return undefined;
  const resolved = nativePrefixArguments(source, RESOLVE, 1)?.[0];
  const rejected =
    nativePrefixArguments(source, REJECT, 1)?.[0] ??
    (chain ? forwardedRejection(source) : undefined);
  const input = resolved ?? rejected ?? (chain ? source : undefined);
  if (input === undefined || (name === 'catch' && rejected === undefined)) return undefined;
  return {
    input,
    index: name === 'then' && rejected !== undefined ? 1 : 0,
    fulfilled: rejected === undefined,
  };
}

/** A quiet omitted rejection handler retains the root rejection through finite native chains. */
export function forwardedRejection(source: CallExpression): Expression | undefined {
  let current = source;
  const seen = new Set<CallExpression>();
  while (seen.size < MAX_CHAIN && !seen.has(current)) {
    seen.add(current);
    const rejected = nativePrefixArguments(current, REJECT, 1)?.[0];
    if (rejected !== undefined) return rejected;
    const receiver = rejectionReceiver(current);
    if (receiver === undefined) return undefined;
    current = receiver;
  }
  return undefined;
}

/** A native hop with no callable rejection handler preserves its original receiver input. */
function rejectionReceiver(current: CallExpression): CallExpression | undefined {
  const hop = rejectionHop(current);
  const receiver = hop === undefined ? undefined : framedQuietSource(hop, undefined, current.end);
  return receiver !== undefined && isCallExpression(receiver) ? receiver : undefined;
}

/** The receiver expression a native hop with no callable rejection handler passes a rejection on from. */
function rejectionHop(current: CallExpression): Expression | undefined {
  const method = unwrapped(current.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  const name = frameMemberName(method);
  if (name !== 'then' && name !== 'catch') return undefined;
  const prefix = framedArgumentPrefix(current, current.arguments, Infinity);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  if (prefix.values.some((argument) => !quietContinuationArgument(argument))) return undefined;
  const handler = prefix.values[name === 'then' ? 1 : 0];
  return handler === undefined || framedQuietPrimitive(handler) ? method.expression : undefined;
}

/** Quiet primitive and inline function creation do not execute an intervening handler. */
function quietContinuationArgument(argument: Expression): boolean {
  const value = unwrapped(argument);
  return framedQuietPrimitive(argument) || isArrowFunction(value) || isFunctionExpression(value);
}
