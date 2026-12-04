import { type Expression, isNewExpression, isRegularExpressionLiteral } from 'typescript/ast';

import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativePropertySelection } from './native-property-selection.ts';

/** Only native RegExp source and flags return primitive strings. */
const REGEXP_STRING_FIELDS: ReadonlySet<string> = new Set(['flags', 'source']);
const REGEXP = new Set(['RegExp']);

/** A selected original native RegExp string getter retains String and Object prototype reads. */
export function nativeRegExpStringValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = nativePropertySelection(value, REGEXP_STRING_FIELDS);
  if (selected === undefined) return false;
  if (!nativeRegExpInstance(selected.receiver, selected.point)) return false;
  if (
    selected.explicitReceiver !== undefined &&
    !nativeRegExpInstance(selected.explicitReceiver, selected.point)
  )
    return false;
  return true;
}

/** A fresh native RegExp and unexposed whole aliases keep their original accessor identity. */
export function nativeRegExpInstance(receiver: Expression, point: Expression): boolean {
  const source = framedQuietSource(receiver, undefined, point.end);
  if (source === undefined) return false;
  if (isRegularExpressionLiteral(source)) return unchangedNativeBind(receiver, point, REGEXP);
  if (!isNewExpression(source) || !framedNativeConstructor(source.expression, REGEXP)) return false;
  if (!unchangedNativeBind(source.expression, point, REGEXP)) return false;
  const prefix = framedArgumentPrefix(source, source.arguments ?? [], Infinity);
  return (
    !prefix.unknown &&
    prefix.alternatives === undefined &&
    prefix.values.every(framedQuietPrimitive)
  );
}
