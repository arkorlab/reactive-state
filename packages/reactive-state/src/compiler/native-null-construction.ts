import {
  type Block,
  type Expression,
  type NewExpression,
  type Node,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isReturnStatement,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedAssignedValues } from './framed-writes.ts';
import { literalInheritsObject } from './native-literal-prototype.ts';

const LIMIT = 2048;

/** A source constructor is definitely null-prototype only for an unconditional direct return. */
export function sourceNullConstruction(call: NewExpression): boolean {
  const target = stableConstructor(call.expression);
  if (target === undefined) return false;
  if (isClassDeclaration(target) || isClassExpression(target)) {
    const constructors = target.members.filter(isConstructorDeclaration);
    return constructors.length === 1 && nullBody(constructors[0]);
  }
  return (isFunctionDeclaration(target) || isFunctionExpression(target)) && nullBody(target);
}

function stableConstructor(source: Expression): Node | undefined {
  let value = unwrapped(source);
  const seen = new Set<Node>();
  while (isIdentifier(value)) {
    if (seen.size >= LIMIT || seen.has(value) || framedAssignedValues(value).length > 0)
      return undefined;
    seen.add(value);
    const declared = frameDeclarationOf(value);
    if (declared === undefined) return undefined;
    if (isClassDeclaration(declared) || isFunctionDeclaration(declared)) return declared;
    if (
      !isVariableDeclaration(declared) ||
      !isIdentifier(declared.name) ||
      !isVariableDeclarationList(declared.parent) ||
      !/^const\b/u.test(declared.parent.getText(declared.getSourceFile())) ||
      declared.initializer === undefined
    )
      return undefined;
    value = unwrapped(declared.initializer);
  }
  return value;
}

function nullBody(value: { readonly body?: Block | undefined } | undefined): boolean {
  const statements = value?.body?.statements;
  if (statements?.length !== 1) return false;
  const statement = statements[0];
  if (
    statement === undefined ||
    !isReturnStatement(statement) ||
    statement.expression === undefined
  )
    return false;
  const answer = unwrapped(statement.expression);
  return isObjectLiteralExpression(answer) && !literalInheritsObject(answer);
}
