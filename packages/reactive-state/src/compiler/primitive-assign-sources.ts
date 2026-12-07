import {
  type Expression,
  isBigIntLiteral,
  isNumericLiteral,
  isStringLiteral,
  isNoSubstitutionTemplateLiteral,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { globalPathOf } from './code-globals.ts';

/** Whether `leaf` is a primitive literal, `void`, or unshadowed `undefined` with no own descriptor or prototype entry. */
export function isPrimitiveNonObjectLeaf(leaf: Expression): boolean {
  return (
    leaf.kind === SyntaxKind.NullKeyword ||
    leaf.kind === SyntaxKind.TrueKeyword ||
    leaf.kind === SyntaxKind.FalseKeyword ||
    isBigIntLiteral(leaf) ||
    isVoidExpression(leaf) ||
    isNumericLiteral(leaf) ||
    isStringLiteral(leaf) ||
    isNoSubstitutionTemplateLiteral(leaf) ||
    globalPathOf(leaf)?.join('.') === 'undefined'
  );
}
