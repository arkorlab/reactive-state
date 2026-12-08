import {
  type Expression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isExpressionWithTypeArguments,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedLiteralPrototypes } from './framed-object-members.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import { regexpConstructionAnswers } from './render-regexp-construction-returns.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const CREATED_PROTOTYPES: ReadonlySet<string> = new Set(['Object.create']);

/** Source-known ordinary and class inheritance retain their original constructor alternatives. */
export function regexpConstructorSources(
  source: Expression,
): readonly Expression[] | null | undefined {
  const value = unwrapped(source);
  if (isNewExpression(value)) return regexpConstructionAnswers(value) ?? null;
  const sources = framedSourceValues(value);
  if (sources !== undefined) return sources;
  if (isObjectLiteralExpression(value)) return framedLiteralPrototypes(value);
  const prototype = isCallExpression(value)
    ? nativePrefixArguments(value, CREATED_PROTOTYPES, 1)?.[0]
    : undefined;
  if (prototype !== undefined)
    return unwrapped(prototype).kind === SyntaxKind.NullKeyword ? [] : [prototype];
  const declared = isIdentifier(value)
    ? (constantOrigin(value) ?? frameDeclarationOf(value))
    : value;
  if (declared === undefined || (!isClassDeclaration(declared) && !isClassExpression(declared)))
    return undefined;
  return (
    declared.heritageClauses?.flatMap((clause) => {
      return clause.token === SyntaxKind.ExtendsKeyword
        ? clause.types.flatMap((base) =>
            isExpressionWithTypeArguments(base) ? [base.expression] : [],
          )
        : [];
    }) ?? []
  );
}
