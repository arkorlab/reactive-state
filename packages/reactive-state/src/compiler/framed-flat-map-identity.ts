import {
  type ArrayLiteralExpression,
  type Expression,
  isArrayLiteralExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isOmittedExpression,
  isSpreadElement,
  isTypeReferenceNode,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { flattenedReturnValues } from './framed-array-flatten.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { frameTypeOf } from './framed-bindings.ts';
import { flatMapWrittenArray } from './framed-flat-map-guards.ts';
import { framedMapKey } from './framed-map-keys.ts';
import { mapperSlotAbsent, mapperSlotValues } from './framed-mapper-slots.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { STANDARD_ERRORS } from './local-type-utility-readings.ts';

/** Literal data and native Error identities occupy one flatMap slot rather than an array layer. */
function identityScalar(source: Expression): boolean {
  return mapperSlotValues(source).every((value) => {
    if (value === 'absent') return true;
    if (typeof value === 'string') return false;
    const actual = unwrapped(value);
    if (isObjectLiteralExpression(actual) || framedMapKey(actual) !== undefined) return true;
    if (isNewExpression(actual) && framedNativeConstructor(actual.expression, STANDARD_ERRORS))
      return true;
    const selected = frameTypeOf(actual);
    return (
      selected?.keys.length === 0 &&
      isTypeReferenceNode(selected.type) &&
      isIdentifier(selected.type.typeName) &&
      framedNativeConstructor(selected.type.typeName, STANDARD_ERRORS)
    );
  });
}

/** Scalar inputs and scalar alternatives each contribute exactly one output slot. */
export function scalarIdentityInputs(
  elements: readonly Expression[],
  alternatives: readonly ArrayElementView[],
): boolean {
  return (
    elements.every((each) => isOmittedExpression(each) || identityScalar(each)) &&
    alternatives.every((each) => (each.keys?.length ?? 0) === 0 && identityScalar(each.value))
  );
}

/** An added array result loses one native layer; a scalar occupies only the first output position. */
export function identityOriginViews(
  view: ArrayElementView,
  index: number | undefined,
): readonly ArrayElementView[] {
  const value = unwrapped(view.value);
  const array =
    isArrayLiteralExpression(value) ||
    flattenedReturnValues(value) !== undefined ||
    flatMapWrittenArray(value);
  if (array) return [{ ...view, index, element: false }];
  return index === undefined || index === 0 ? [view] : [];
}

interface IdentityRead {
  readonly index: number | undefined;
  readonly stable: (value: Expression) => boolean;
  readonly defaults: readonly ArrayElementView[] | undefined;
  readonly replacements: readonly ArrayElementView[];
}

/** Select an output only while every possible result agrees on the number of slots it contributes. */
export function fixedIdentityViews(
  source: ArrayLiteralExpression,
  read: IdentityRead,
): readonly ArrayElementView[] | undefined {
  if (read.index === undefined) return undefined;
  const fromEnd = read.index < 0;
  let offset = fromEnd ? -read.index - 1 : read.index;
  const elements = fromEnd ? source.elements.toReversed() : source.elements;
  for (const input of elements) {
    if (isOmittedExpression(input)) continue;
    const segment = inputSegment(input, fromEnd ? -offset - 1 : offset, read);
    if (segment === undefined) return undefined;
    if (offset < segment.width) return segment.matched;
    offset -= segment.width;
  }
  return [];
}

/** The selected output within one source input, when its alternatives have an agreed width. */
interface FixedSegment {
  readonly width: number;
  readonly matched: ArrayElementView[];
}

function inputSegment(
  input: Expression,
  position: number,
  read: IdentityRead,
): FixedSegment | undefined {
  if (isSpreadElement(input)) return undefined;
  const candidates = inputOrigins(input, read);
  return candidates === undefined ? undefined : fixedSegment(candidates, position, read.stable);
}

/** Each candidate must place the next mapper invocation at the same output offset. */
function fixedSegment(
  candidates: readonly ArrayElementView[],
  position: number,
  stable: (value: Expression) => boolean,
): FixedSegment | undefined {
  let width: number | undefined;
  const matched: ArrayElementView[] = [];
  for (const view of candidates) {
    if ((view.keys?.length ?? 0) !== 0) return undefined;
    const array = stable(view.value) ? flattenedReturnValues(view.value) : undefined;
    const length = array?.length ?? (identityScalar(view.value) ? 1 : undefined);
    if (length === undefined || (width !== undefined && width !== length)) return undefined;
    width = length;
    if (position >= -length && position < length)
      matched.push({
        ...view,
        value: array?.at(position) ?? view.value,
        index: undefined,
        element: true,
      });
  }
  return width === undefined ? undefined : { width, matched };
}

/** Defaults replace an absent argument, while assignments remain alternatives for every invocation. */
function inputOrigins(input: Expression, read: IdentityRead): ArrayElementView[] | undefined {
  const original = { value: input, element: true, index: undefined };
  const slots = mapperSlotValues(input);
  if (read.defaults === undefined || slots.every((slot) => !mapperSlotAbsent(slot)))
    return [original, ...read.replacements];
  if (read.defaults.length === 0) return undefined;
  const alternatives = [...read.defaults, ...read.replacements];
  if (slots.some((slot) => slot !== 'absent')) alternatives.push(original);
  return alternatives;
}
