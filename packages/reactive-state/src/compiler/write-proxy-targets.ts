import {
  type CallExpression,
  type Expression,
  isSpreadElement,
  type NewExpression,
  type Node,
} from 'typescript/ast';

import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import {
  containedContext,
  heldByCall,
  originQuery,
  type returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { heldByConstruction, heldByReflectedConstruction } from './write-construction-returns.ts';
import { heldByEntryResult } from './write-entry-result-origins.ts';
import type { HeldImport } from './write-import-origins.ts';
import { heldByMemberCall } from './write-member-call-origins.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { heldByProxyGet } from './write-proxy-get-origins.ts';

/** Proven native Proxy views retain possible original target writes, without executing traps. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
interface Target {
  readonly value: Expression;
  readonly whole?: true;
}
const PROXIES: ReadonlySet<string> = new Set(['Proxy']);
const REVOCABLE: ReadonlySet<string> = new Set(['Proxy.revocable']);
const CONSTRUCT: ReadonlySet<string> = new Set(['Reflect.construct']);

/** Finite native target positions stay selected; unread prefixes conservatively retain original actuals. */
function proxyTargets(
  call: CallExpression | NewExpression,
  given: readonly Expression[],
): readonly Target[] {
  const prefix = framedArgumentPrefix(call, given, 1);
  if (!prefix.unknown && prefix.alternatives === undefined) {
    const value = prefix.values[0];
    return value === undefined ? [] : [{ value }];
  }
  return given.map((value) => {
    return {
      value: isSpreadElement(value) ? value.expression : value,
      whole: true,
    };
  });
}

/** Positive target supplements share exactly the original source-return query identity and bound. */
function queryStopped(
  call: CallExpression | NewExpression,
  path: readonly string[],
  scene: Scene,
): boolean {
  const followed = scene.get(call);
  return (
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true
  );
}

/** Ordinary constructors retain their previous body analysis; native Proxy adds its original first target. */
export function heldByProxyConstruction(
  call: NewExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (!framedNativeConstructor(call.expression, PROXIES))
    return heldByConstruction(call, path, scene, held);
  const stopped = queryStopped(call, path, scene);
  const prior = heldByConstruction(call, path, scene, held);
  if (stopped) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const retained = proxyTargets(call, call.arguments ?? []).flatMap(({ value, whole }) => {
    return held(value, whole === true ? [] : by, scene).map((each): HeldImport => {
      return {
        ...each,
        fromCall: true,
      };
    });
  });
  return [
    ...prior,
    ...retained,
    ...heldByProxyGet({ call, given: call.arguments ?? [], path: by, scene }, held),
  ];
}

/** A native revocable result's proxy field contains its target; its other known fields do not. */
export function heldByProxyCall(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const native = framedNativeArguments(call, REVOCABLE);
  if (native === undefined || native.constructed) {
    const prior =
      heldByReflectedProxy(call, path, scene, held) ?? heldByEntryResult(call, path, scene, held);
    // A native construction of what the code shows, and a call of a member a construction filled.
    return [
      ...prior,
      ...(heldByReflectedConstruction(call, path, scene, held) ?? []),
      ...heldByMemberCall(call, scene, held),
    ];
  }
  const stopped = queryStopped(call, path, scene);
  const prior = heldByCall(call, path, scene, held);
  if (stopped) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const first = by[0];
  if (first !== undefined && first !== 'proxy') return prior;
  const consumed = first === 'proxy' ? 1 : 0;
  const rest = by.slice(consumed);
  let targets: readonly Target[];
  if (native.args === undefined) {
    targets = native.applied === undefined ? [] : [{ value: native.applied, whole: true }];
  } else {
    targets = proxyTargets(call, native.args);
  }
  const offsets = by.length === 0 ? [0, 1] : [consumed];
  const retained = targets.flatMap(({ value, whole }) => {
    return offsets.flatMap((offset) => {
      const context = shiftedContext(containedContext(scene), offset);
      return held(value, whole === true ? [] : rest, context).map((each): HeldImport => {
        return {
          ...each,
          fromCall: true,
        };
      });
    });
  });
  const get =
    first === 'proxy' && native.args !== undefined
      ? heldByProxyGet(
          {
            call,
            given: native.args,
            path: rest,
            scene: shiftedContext(containedContext(scene), 1),
          },
          held,
        )
      : [];
  return [...prior, ...retained, ...get];
}

/** A fixed native Reflect.construct frame keeps the Proxy target and written get trap. */
function heldByReflectedProxy(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  const frame = nativePrefixArguments(call, CONSTRUCT, 2);
  const constructor = frame?.[0];
  const input = frame?.[1];
  if (
    constructor === undefined ||
    input === undefined ||
    !framedNativeConstructor(constructor, PROXIES)
  )
    return undefined;
  const given = framedAppliedArguments(call, input);
  if (given === undefined) return undefined;
  const stopped = queryStopped(call, path, scene);
  const prior = heldByEntryResult(call, path, scene, held);
  if (stopped) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const retained = proxyTargets(call, given).flatMap(({ value, whole }) => {
    return held(value, whole === true ? [] : by, scene).map((each): HeldImport => {
      return {
        ...each,
        fromCall: true,
      };
    });
  });
  return [...prior, ...retained, ...heldByProxyGet({ call, given, path: by, scene }, held)];
}
