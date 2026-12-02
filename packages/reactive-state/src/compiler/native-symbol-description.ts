import { type Expression, isCallExpression } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeNumericGetterSelection } from './native-typed-array-length.ts';

const DESCRIPTION = new Set(['description']);
const SYMBOL = new Set(['Symbol', 'Symbol.prototype.description']);
const OBJECT = new Set(['Object']);
const LIMIT = { expressions: 2048 } as const;
const WELL_KNOWN = new Set([
  'Symbol.asyncIterator',
  'Symbol.hasInstance',
  'Symbol.isConcatSpreadable',
  'Symbol.iterator',
  'Symbol.match',
  'Symbol.matchAll',
  'Symbol.replace',
  'Symbol.search',
  'Symbol.species',
  'Symbol.split',
  'Symbol.toPrimitive',
  'Symbol.toStringTag',
  'Symbol.unscopables',
]);

/** A well-known native Symbol's description is a String. */
export function nativeSymbolDescriptionValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = nativeNumericGetterSelection(value, DESCRIPTION);
  if (selected === undefined || !nativeSymbolValue(selected.receiver, selected.point)) return false;
  return (
    selected.explicitReceiver === undefined ||
    nativeSymbolValue(selected.explicitReceiver, selected.point)
  );
}

/** Original well-known Symbol values and their native Object wrappers retain symbol identity. */
function nativeSymbolValue(receiver: Expression, point: Expression): boolean {
  const seen = new Set<Expression>();
  const wrappers: { readonly callee: Expression; readonly point: Expression }[] = [];
  let current = receiver;
  let readPoint = point;
  while (seen.size < LIMIT.expressions) {
    const source = framedQuietSource(current, undefined, readPoint.end);
    if (source === undefined) return false;
    const value = unwrapped(source);
    if (seen.has(value)) return false;
    seen.add(value);
    if (WELL_KNOWN.has(globalPathOf(value)?.join('.') ?? '')) {
      if (!unchangedNativeBind(value, readPoint, SYMBOL)) return false;
      return wrappers
        .toReversed()
        .every(({ callee, point: at }) => unchangedNativeBind(callee, at, OBJECT));
    }
    if (
      !isCallExpression(value) ||
      value.arguments.length !== 1 ||
      !framedNativeConstructor(value.expression, OBJECT)
    )
      return false;
    const argument = value.arguments[0];
    if (argument === undefined) return false;
    wrappers.push({ callee: value.expression, point: readPoint });
    current = argument;
    readPoint = value;
  }
  return false;
}
