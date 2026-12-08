import {
  type ArrayLiteralExpression,
  type CallExpression,
  type Expression,
  type Node,
  isArrayLiteralExpression,
  isOmittedExpression,
  isSpreadElement,
  isVoidExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { iteratorQuietValues } from './framed-iterator-guards.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { framedOriginPrefix } from './framed-origin-prefix.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import {
  awaitedContext,
  containedContext,
  elementContext,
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

/**
 * The elements of an awaited native `Array.fromAsync` over a written literal that a read selects,
 * where the awaited array is read at once or saved in a binding and read there: the one a numeric
 * index names, or, where the index is one the compile cannot tell (`list[index]`, a loop's `k`) and
 * the read is of the elements, each of them.
 */
export function heldByAsyncArrayFrom(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (scene.awaitedAt?.includes(0) !== true) return [];
  const key = path[0];
  const index = key !== undefined && /^(?:0|[1-9]\d*)$/u.test(key) ? Number(key) : undefined;
  if (index === undefined && scene.elements !== true) return [];
  const source = sourceArray(call);
  if (source === undefined) return [];
  const selected = index === undefined ? source.elements : [source.elements[index]];
  const marker = `array-from-async:${originQuery(path, scene)}`;
  const visited = scene.get(call) ?? new Set<string>();
  if (visited.has(marker)) return [];
  visited.add(marker);
  scene.set(call, visited);
  const shifted = shiftedContext(containedContext(scene), 1);
  const fulfilled = awaitedContext(shifted, [0, ...(shifted.awaitedAt ?? [])]);
  const context = returnedContext(
    index === undefined ? elementContext(fulfilled, false) : fulfilled,
  );
  return selected.flatMap((element) => {
    return element === undefined || isOmittedExpression(element)
      ? []
      : held(element, path.slice(1), context);
  });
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

/** An explicit native undefined or a quiet void expression leaves the mapper absent. */
function undefinedMapper(expression: Expression): boolean {
  const value = unwrapped(expression);
  return (
    framedNativeConstructor(value, UNDEFINED) ||
    (isVoidExpression(value) && framedQuietData(value.expression))
  );
}
