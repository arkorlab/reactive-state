import {
  type CallExpression,
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';

const METHODS = new Set(['String.prototype.indexOf', 'String.prototype.lastIndexOf']);
export const STRING_INDEX_OWNERS = new Set([
  'String',
  'String.prototype.indexOf',
  'String.prototype.lastIndexOf',
]);

/** A fixed native bind retains the original quiet string receiver and Number index result. */
export function nativeBoundStringIndexResult(call: CallExpression): boolean {
  const source = framedQuietSource(call.expression, undefined, call.end);
  if (source === undefined) return false;
  const bound = boundCallOf({ expression: source });
  if (bound === undefined || !framedNativeConstructor(bound.source, METHODS)) return false;
  if (!framedQuietInputs(bound.binding.arguments, STRING_INDEX_OWNERS)) return false;
  if (!unchangedNativeBind(bound.source, bound.binding, STRING_INDEX_OWNERS)) return false;
  const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return false;
  const receiver = prefix.values[0];
  if (receiver === undefined) return false;
  const text = framedQuietSource(receiver, undefined, bound.binding.end);
  return text !== undefined && (isStringLiteral(text) || isNoSubstitutionTemplateLiteral(text));
}
