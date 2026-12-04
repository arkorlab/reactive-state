import {
  type Expression,
  isAwaitExpression,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isIdentifier,
  isPropertyAccessExpression,
  isReturnStatement,
  isSourceFile,
  isVariableDeclaration,
  isVariableStatement,
  isVariableDeclarationList,
  isStatement,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { outermost } from './framed-written-targets.ts';

/** The value installed by an immediately preceding assignment to this binding or native prototype. */
export function precedingMemberValue(
  receiver: Expression,
  key: string,
  prototype?: string,
): Expression | undefined {
  const statement = readStatement(receiver);
  if (statement === undefined) return undefined;
  const prior = previousOperation(statement);
  if (prior === undefined || !isExpressionStatement(prior)) return undefined;
  const write = unwrapped(prior.expression);
  if (!isBinaryExpression(write) || write.operatorToken.kind !== SyntaxKind.EqualsToken)
    return undefined;
  const target = unwrapped(write.left);
  if (
    (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) ||
    frameMemberName(target) !== key
  )
    return undefined;
  const of = unwrapped(target.expression);
  if (prototype !== undefined && globalPathOf(of)?.join('.') === prototype) return write.right;
  const read = unwrapped(receiver);
  if (!isIdentifier(of) || !isIdentifier(read)) return undefined;
  if (of.text === read.text && frameDeclarationOf(of) === frameDeclarationOf(read))
    return write.right;
  const origin = constantOrigin(of);
  return origin !== undefined && origin === constantOrigin(read) ? write.right : undefined;
}

/** A simple local declaration with a quiet initializer cannot replace a previous member. */
function previousOperation(statement: Statement): Statement | undefined {
  const { parent } = statement;
  if (!isBlock(parent) && !isSourceFile(parent)) return undefined;
  for (let index = parent.statements.indexOf(statement) - 1; index >= 0; index -= 1) {
    const prior = parent.statements[index];
    if (prior === undefined || !isVariableStatement(prior)) return prior;
    const quiet = prior.declarationList.declarations.every(
      ({ name, initializer }) =>
        isIdentifier(name) && (initializer === undefined || framedQuietData(initializer)),
    );
    if (!quiet) return prior;
  }
  return undefined;
}

/** The selected receiver is evaluated before any side effects in its own statement. */
function readStatement(receiver: Expression): Statement | undefined {
  let node = outermost(receiver);
  for (;;) {
    const { parent } = node;
    if (
      (isPropertyAccessExpression(parent) ||
        isElementAccessExpression(parent) ||
        isCallExpression(parent) ||
        isAwaitExpression(parent)) &&
      parent.expression === node
    ) {
      node = outermost(parent);
      continue;
    }
    if (isExpressionStatement(parent) || isReturnStatement(parent)) return parent;
    if (
      isVariableDeclaration(parent) &&
      Object.is(parent.initializer, node) &&
      isVariableDeclarationList(parent.parent) &&
      Object.is(parent.parent.declarations[0], parent)
    )
      return isStatement(parent.parent.parent) ? parent.parent.parent : undefined;
    return undefined;
  }
}
