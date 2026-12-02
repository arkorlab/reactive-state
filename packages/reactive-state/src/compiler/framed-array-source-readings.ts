import {
  type ArrayLiteralExpression,
  type Expression,
  isSpreadElement,
  type Node,
  type SpreadElement,
} from 'typescript/ast';

import { writtenArrayElements } from './framed-array-elements.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { UnfollowableError } from './framed-getter-writes.ts';

interface SpreadProof {
  readonly mutatorResults?: boolean;
  readonly spread?: (
    spread: SpreadElement,
    array: ArrayLiteralExpression,
    position: number | undefined,
    keys: readonly string[],
  ) => readonly ArrayElementView[] | undefined;
}

interface InsertionProof {
  readonly error: (value: Expression, keys?: readonly string[]) => boolean;
}

/**
 * A spread's source keeps every element possible, still followed for what the reading copies
 * (`copied`); a projection at the position, known or not, adds its values, read on by the keys.
 */
export function spreadReadings(
  spread: SpreadElement,
  array: ArrayLiteralExpression,
  reading: ArrayElementView,
  proof: SpreadProof,
): readonly ArrayElementView[] {
  const { index, keys, copied } = reading;
  const source: ArrayElementView = {
    value: spread.expression,
    index: undefined,
    keys,
    copied,
    ...(proof.mutatorResults === true && { capture: reading.capture ?? spread }),
  };
  const readings: ArrayElementView[] = [source];
  if (index !== undefined && (index < (reading.start ?? 0) || index >= (reading.end ?? Infinity)))
    return readings;
  const projected = proof.spread?.(spread, array, index, keys ?? []);
  if (projected !== undefined) readings.push(...projected);
  return readings;
}

/**
 * Possible inserted values retain selection identity without converting nested arrays into their
 * elements. An array a native object mutator may write is not followed: it may hold an error.
 */
export function insertedErrors(
  reading: ArrayElementView,
  read: Node | undefined,
  proof: InsertionProof,
  pending: ArrayElementView[],
): boolean {
  const capture = reading.capture ?? read;
  if (capture === undefined) return false;
  const { keys, copied } = reading;
  let written: ReturnType<typeof writtenArrayElements>;
  try {
    written = writtenArrayElements(reading.value, capture, reading.index);
  } catch (error) {
    if (error instanceof UnfollowableError) return true;
    throw error;
  }
  for (const source of written) {
    const element = source.value;
    if (source.array === true) {
      pending.push({ value: element, index: undefined, keys, copied, capture });
      continue;
    }
    if (source.keys.length === 0 && isSpreadElement(element))
      pending.push({ value: element.expression, index: undefined, keys, copied, capture });
    else if (proof.error(element, [...source.keys, ...(keys ?? [])])) return true;
  }
  return false;
}
