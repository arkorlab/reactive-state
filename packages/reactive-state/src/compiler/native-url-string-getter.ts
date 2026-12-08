import { type Expression, isNewExpression } from 'typescript/ast';

import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativePropertySelection } from './native-property-selection.ts';

/** These standard URL accessors return primitive strings, unlike searchParams. */
const URL_STRING_FIELDS: ReadonlySet<string> = new Set([
  'hash',
  'host',
  'hostname',
  'href',
  'origin',
  'password',
  'pathname',
  'port',
  'protocol',
  'search',
  'username',
]);
const URLS = new Set(['URL']);

/** A selected original native URL string getter retains String and Object prototype reads. */
export function nativeUrlStringValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = nativePropertySelection(value, URL_STRING_FIELDS);
  if (selected === undefined) return false;
  if (!nativeUrlInstance(selected.receiver, selected.point)) return false;
  if (
    selected.explicitReceiver !== undefined &&
    !nativeUrlInstance(selected.explicitReceiver, selected.point)
  )
    return false;
  return true;
}

/** A fresh native URL and unexposed whole aliases keep their original accessor identity. */
function nativeUrlInstance(receiver: Expression, point: Expression): boolean {
  const source = framedQuietSource(receiver, undefined, point.end);
  if (source === undefined || !isNewExpression(source)) return false;
  if (!framedNativeConstructor(source.expression, URLS)) return false;
  if (!unchangedNativeBind(source.expression, point, URLS)) return false;
  const prefix = framedArgumentPrefix(source, source.arguments ?? [], Infinity);
  return (
    !prefix.unknown &&
    prefix.alternatives === undefined &&
    prefix.values.every(framedQuietPrimitive)
  );
}
