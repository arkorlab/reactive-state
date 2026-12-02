import {
  type Expression,
  isComputedPropertyName,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isPrefixUnaryExpression,
  SyntaxKind,
  isStringLiteral,
  type NumericLiteral,
  type PropertyName,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';

/** The key JavaScript gives a member written as the number `key` is: `'1.5'` of `1.50`. */
export function numberKey(key: NumericLiteral): string | undefined {
  const value = Number(key.text);
  return Number.isNaN(value) ? undefined : String(value);
}

/**
 * What a key the code computes is, as text: of text, a template or a number, `'box'`, `0`. None of
 * anything else, which may be any.
 */
export function keyName(computed: Expression): string | undefined {
  const key = unwrapped(computed);
  if (isNumericLiteral(key)) {
    return numberKey(key);
  }
  if (
    isPrefixUnaryExpression(key) &&
    (key.operator === SyntaxKind.MinusToken || key.operator === SyntaxKind.PlusToken)
  ) {
    const operand = unwrapped(key.operand);
    if (isNumericLiteral(operand))
      return String((key.operator === SyntaxKind.MinusToken ? -1 : 1) * Number(operand.text));
  }
  return isStringLiteral(key) || isNoSubstitutionTemplateLiteral(key) ? key.text : undefined;
}

/**
 * What a name an object's member is written under is, as text: `box` of `{ box }`, of `{ 'box': x }`,
 * of a key the code computes of text, a template or a number, `{ ['box']: x }`, `{ [0]: x }`. None
 * of a key the code computes of anything else, which may be any.
 */
export function memberName(name: PropertyName): string | undefined {
  if (isComputedPropertyName(name)) {
    return keyName(name.expression);
  }
  if (isNumericLiteral(name)) {
    return numberKey(name);
  }
  return isIdentifier(name) || isStringLiteral(name) ? name.text : undefined;
}
