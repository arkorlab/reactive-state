import {
  type Expression,
  isElementAccessExpression,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';

/** A source-known string primitive's own length is a Number. */
export function nativeStringLengthValue(expression: Expression): boolean {
  const source = framedQuietSource(expression, undefined, expression.end);
  if (source === undefined) return false;
  const value = unwrapped(source);
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) return false;
  if (frameMemberName(value) !== 'length') return false;
  const receiver = framedQuietSource(value.expression, undefined, value.end);
  return (
    receiver !== undefined &&
    (isStringLiteral(receiver) || isNoSubstitutionTemplateLiteral(receiver))
  );
}
