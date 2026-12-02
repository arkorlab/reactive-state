import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedPromiseContinuationInput } from './framed-finally-results.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { heldByCall, originQuery, returnedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { importedWrappedPromiseInput } from './write-imported-promise-inputs.ts';
import { heldByPromiseBatch } from './write-promise-batches.ts';
import { heldByNativeContinuationInput } from './write-promise-continuation-inputs.ts';
import { promiseContinuationAnswers } from './write-promise-continuation-origins.ts';
import { heldByPromiseTry } from './write-promise-try.ts';
import { nativeBoundPrefixArguments, nativePrefixArguments } from './write-prototype-arguments.ts';
import { heldByResolversContinuation } from './write-resolvers-continuations.ts';

/** Awaited native resolve inputs add possible holder origins beside existing source-call results. */

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const PROMISES: ReadonlySet<string> = new Set(['Promise']);
const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);

/** Only the original finite first argument of a source-known native resolve is selected. */
function resolveInput(call: CallExpression): Expression | undefined {
  const input = nativePrefixArguments(call, RESOLVES, 1)?.[0];
  if (input !== undefined) return input;
  const source = nativeCallableSource(call.expression).source;
  const bound = boundCallOf({ expression: source });
  const captured = nativeBoundPrefixArguments(call, RESOLVES, 1, bound)?.[0];
  if (captured !== undefined) return captured;
  const method = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) ||
    frameMemberName(method) !== 'resolve' ||
    !framedNativeConstructor(method.expression, PROMISES)
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values[0];
}

/** An original imported resolve target gates its finite input until program-native identity is read. */
function importedResolveInput(
  call: CallExpression,
): { readonly value: Expression; readonly source: Expression } | undefined {
  const method = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) ||
    frameMemberName(method) !== 'resolve' ||
    functionSources(method.expression).imports.length === 0
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const value = prefix.values[0];
  return value === undefined ? undefined : { value, source: method };
}

/** Only fulfillment of this value unwraps its possible input; contained Promise fields stay wrapped. */
export function heldByPromiseResolution(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  if (stopped || scene.awaitedAt?.includes(0) !== true) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const callbacks = promiseContinuationAnswers(call).flatMap((answer) =>
    held(answer, by, returnedContext(scene)),
  );
  const fromTry = heldByPromiseTry(call, path, scene, held);
  const fromResolvers = heldByResolversContinuation(call, path, scene, held);
  const fromNativeInput = heldByNativeContinuationInput(call, path, scene, held);
  const local = resolveInput(call) ?? framedPromiseContinuationInput(call);
  const imported =
    local === undefined
      ? (importedResolveInput(call) ?? importedWrappedPromiseInput(call))
      : undefined;
  const input = local ?? imported?.value;
  if (input === undefined)
    return [
      ...prior,
      ...callbacks,
      ...fromTry,
      ...fromResolvers,
      ...fromNativeInput,
      ...heldByPromiseBatch(call, path, scene, held),
    ];
  const origins = held(input, by, returnedContext(scene));
  return [
    ...prior,
    ...callbacks,
    ...fromTry,
    ...fromResolvers,
    ...fromNativeInput,
    ...origins.map((each): HeldImport => {
      return {
        ...each,
        fromCall: true,
        ...(imported !== undefined && {
          promiseCallees: [...(each.promiseCallees ?? []), imported.source],
        }),
      };
    }),
  ];
}
