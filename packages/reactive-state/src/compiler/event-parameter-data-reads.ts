import {
  type Expression,
  type Identifier,
  isBinaryExpression,
  isBlock,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isVariableStatement,
  type Node,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  isParameterDeclaration,
  type Statement,
  SyntaxKind,
  isSignatureDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedQuietData } from './framed-native-evaluation.ts';

interface Replacement {
  readonly field: string;
  readonly value: ObjectLiteralExpression;
}

/** A closed immediate helper read sees definite own data, not the actual's earlier Event field. */
export function eventParameterDataRead(name: Identifier, actual: Expression): boolean {
  const parameter = frameDeclarationOf(name);
  const object = unwrapped(actual);
  if (
    parameter === undefined ||
    !isParameterDeclaration(parameter) ||
    !isIdentifier(parameter.name) ||
    !solePlainParameter(parameter) ||
    !isObjectLiteralExpression(object)
  )
    return false;
  const replacement = closedReplacement(name, parameter);
  return (
    replacement !== undefined &&
    ownsPlainData(object, replacement.field) &&
    ownsPlainData(replacement.value, 'timeStamp') &&
    framedQuietData(replacement.value)
  );
}

/** Exactly one const assignment precedes the same original direct returned timestamp read. */
function closedReplacement(
  name: Identifier,
  parameter: ParameterDeclaration,
): Replacement | undefined {
  const { body } = parameter.parent as Node & { readonly body?: Node };
  if (body === undefined || !isBlock(body) || body.statements.length !== 2) return undefined;
  const [setup, returned] = body.statements;
  if (setup === undefined || returned === undefined || !isReturnStatement(returned))
    return undefined;
  const field = returnedField(name, returned.expression);
  if (field === undefined) return undefined;
  const value = assignedData(setup, parameter, field);
  return value === undefined ? undefined : { field, value };
}

/** The member receiver is this exact original formal read, with no alias or extra work. */
function returnedField(name: Identifier, expression: Expression | undefined): string | undefined {
  if (expression === undefined) return undefined;
  const read = unwrapped(expression);
  if (
    (!isPropertyAccessExpression(read) && !isElementAccessExpression(read)) ||
    frameMemberName(read) !== 'timeStamp'
  )
    return undefined;
  const receiver = unwrapped(read.expression);
  return (isPropertyAccessExpression(receiver) || isElementAccessExpression(receiver)) &&
    unwrapped(receiver.expression) === name
    ? frameMemberName(receiver)
    : undefined;
}

/** The original quiet literal replaces an existing writable own data field on the fresh actual. */
function assignedData(
  statement: Statement,
  parameter: ParameterDeclaration,
  field: string,
): ObjectLiteralExpression | undefined {
  if (
    !isVariableStatement(statement) ||
    !/^const\s/u.test(statement.declarationList.getText(statement.getSourceFile())) ||
    statement.declarationList.declarations.length !== 1
  )
    return undefined;
  const declared = statement.declarationList.declarations[0];
  if (declared === undefined || !isIdentifier(declared.name) || declared.initializer === undefined)
    return undefined;
  const assignment = unwrapped(declared.initializer);
  if (
    !isBinaryExpression(assignment) ||
    assignment.operatorToken.kind !== SyntaxKind.EqualsToken ||
    !writesField(assignment.left, parameter, field)
  )
    return undefined;
  const value = unwrapped(assignment.right);
  return isObjectLiteralExpression(value) ? value : undefined;
}

/** Only the same plain formal and one known field form the definite assignment target. */
function writesField(target: Expression, parameter: ParameterDeclaration, field: string): boolean {
  const member = unwrapped(target);
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    frameMemberName(member) !== field
  )
    return false;
  const root = unwrapped(member.expression);
  return isIdentifier(root) && frameDeclarationOf(root) === parameter;
}

/** Closed ordinary literals create writable own data fields without spreads or prototype setters. */
function ownsPlainData(object: ObjectLiteralExpression, field: string): boolean {
  let found = false;
  for (const property of object.properties) {
    if (
      (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) ||
      isPrototypeEntry(property)
    )
      return false;
    const key = writtenArrayKey(property.name);
    if (key === undefined) return false;
    if (key === field) found = true;
  }
  return found;
}

/** No other parameter initializer can replace the actual's own descriptor before this body. */
function solePlainParameter(parameter: ParameterDeclaration): boolean {
  const owner = parameter.parent;
  return (
    isSignatureDeclaration(owner) &&
    owner.parameters.length === 1 &&
    owner.parameters[0] === parameter &&
    parameter.initializer === undefined &&
    parameter.dotDotDotToken === undefined
  );
}
