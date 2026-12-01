import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isMethodDeclaration,
  isSpreadElement,
  isYieldExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';

/** Direct yields from locally known synchronous generators retain possible first bind receivers. */
export function generatorReaderReceivers(binding: CallExpression): readonly Expression[] {
  return binding.arguments.flatMap((argument) => {
    if (!isSpreadElement(argument)) return [];
    const spread = unwrapped(argument.expression);
    if (!isCallExpression(spread) || spread.arguments.length > 0) return [];
    return functionSources(spread.expression).functions.flatMap((candidate) => {
      if (
        (!isFunctionDeclaration(candidate) &&
          !isFunctionExpression(candidate) &&
          !isMethodDeclaration(candidate)) ||
        candidate.asteriskToken === undefined ||
        candidate.parameters.length > 0 ||
        candidate.body === undefined ||
        candidate.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true
      )
        return [];
      return candidate.body.statements.flatMap((statement) => {
        if (!isExpressionStatement(statement)) return [];
        const value = unwrapped(statement.expression);
        return isYieldExpression(value) &&
          value.asteriskToken === undefined &&
          value.expression !== undefined
          ? [value.expression]
          : [];
      });
    });
  });
}
