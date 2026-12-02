import {
  type ArrayLiteralExpression,
  type CallExpression,
  type Expression,
  type Node,
  isArrayLiteralExpression,
  isAwaitExpression,
  isElementAccessExpression,
  isOmittedExpression,
  isSpreadElement,
  isVoidExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { iteratorQuietValues } from './framed-iterator-guards.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { framedOriginPrefix } from './framed-origin-prefix.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import {
  awaitedContext,
  containedContext,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

/** An awaited source-known literal array supplies original fulfilled values to fromAsync. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const FROM_ASYNC = new Set(['Array.fromAsync']);
const ARRAY = new Set(['Array']);
const UNDEFINED = new Set(['undefined']);

export function heldByAsyncArrayFrom(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (scene.awaitedAt?.includes(0) !== true || !immediateAwaitedIndex(call)) return [];
  const key = path[0];
  if (key === undefined || !/^(?:0|[1-9]\d*)$/u.test(key)) return [];
  const source = sourceArray(call);
  if (source === undefined) return [];
  const selected = source.elements[Number(key)];
  if (selected === undefined || isOmittedExpression(selected)) return [];
  const marker = `array-from-async:${originQuery(path, scene)}`;
  const visited = scene.get(call) ?? new Set<string>();
  if (visited.has(marker)) return [];
  visited.add(marker);
  scene.set(call, visited);
  const shifted = shiftedContext(containedContext(scene), 1);
  const fulfilled = awaitedContext(shifted, [0, ...(shifted.awaitedAt ?? [])]);
  return held(selected, path.slice(1), returnedContext(fulfilled));
}

/** The original native input is a finite literal and every ignored argument remains quiet. */
function sourceArray(call: CallExpression): ArrayLiteralExpression | undefined {
  if (!framedNativeConstructor(call.expression, FROM_ASYNC)) return undefined;
  if (!unchangedNativeBind(call.expression, call, ARRAY) || !framedOriginPrefix(call))
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, Infinity);
  if (prefix.unknown || prefix.alternatives !== undefined) return undefined;
  const [source, mapper, ...ignored] = prefix.values;
  if ((mapper !== undefined && !undefinedMapper(mapper)) || !iteratorQuietValues(ignored))
    return undefined;
  if (source === undefined) return undefined;
  const value = unwrapped(source);
  return isArrayLiteralExpression(value) && !value.elements.some((each) => isSpreadElement(each))
    ? value
    : undefined;
}

/** The selected array is consumed at the original await rather than through a saved shell. */
function immediateAwaitedIndex(call: CallExpression): boolean {
  const awaiting = useOf(call).parent;
  if (!isAwaitExpression(awaiting)) return false;
  const { at, parent } = useOf(awaiting);
  return isElementAccessExpression(parent) && parent.expression === at;
}

/** An explicit native undefined or a quiet void expression leaves the mapper absent. */
function undefinedMapper(expression: Expression): boolean {
  const value = unwrapped(expression);
  return (
    framedNativeConstructor(value, UNDEFINED) ||
    (isVoidExpression(value) && framedQuietData(value.expression))
  );
}
