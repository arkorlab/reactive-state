import {
  type CallExpression,
  type ClassDeclaration,
  type ConstructorDeclaration,
  type Identifier,
  isBlock,
  isClassDeclaration,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExpressionStatement,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isReturnStatement,
  type MethodDeclaration,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { keyOf } from './class-member-entries.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedQuietData, framedQuietInputs } from './framed-native-evaluation.ts';
import { referencesOf } from './write-handed-references.ts';

const NO_NATIVE: ReadonlySet<string> = new Set();

function plainParameters(parameters: readonly ParameterDeclaration[]): boolean {
  return parameters.every((parameter) => {
    return (
      isIdentifier(parameter.name) &&
      parameter.initializer === undefined &&
      parameter.dotDotDotToken === undefined &&
      (parameter.modifiers?.length ?? 0) === 0
    );
  });
}

/** A custom method with no setup or effects merely returns a value the constructor discards. */
function quietMethod(method: MethodDeclaration): boolean {
  const statements = method.body?.statements;
  if (statements === undefined || method.asteriskToken !== undefined) return false;
  if ((method.modifiers?.length ?? 0) > 0 || !plainParameters(method.parameters)) return false;
  const [returned] = statements;
  if (returned === undefined) return true;
  if (statements.length !== 1 || !isReturnStatement(returned)) return false;
  if (returned.expression === undefined) return true;
  const value = unwrapped(returned.expression);
  if (
    isIdentifier(value) &&
    method.parameters.some(
      (parameter) => isIdentifier(parameter.name) && parameter.name.text === value.text,
    )
  )
    return true;
  return framedQuietData(value);
}

/** Class definition and field initialization have no chance to replace the method or leak this. */
function quietFields(
  declared: ClassDeclaration,
  constructor: ConstructorDeclaration,
  method: string,
): ReadonlySet<string> | undefined {
  const methods = declared.members.filter(
    (member): member is MethodDeclaration =>
      isMethodDeclaration(member) && keyOf(member.name) === method,
  );
  const [target] = methods;
  if (target === undefined || methods.length !== 1 || !quietMethod(target)) return undefined;
  const fields = new Set<string>();
  for (const member of declared.members) {
    if (member === constructor || member === target) continue;
    if (isMethodDeclaration(member) && plainMethod(member)) continue;
    if (!isPropertyDeclaration(member) || (member.modifiers?.length ?? 0) > 0) return undefined;
    const key = keyOf(member.name);
    if (key === undefined || key === method) return undefined;
    const { initializer } = member;
    if (initializer !== undefined && !framedQuietData(initializer)) return undefined;
    fields.add(key);
  }
  return fields;
}

/** A separate method's body is deferred, and defining its name and parameters has no effects. */
function plainMethod(member: MethodDeclaration): boolean {
  return (
    keyOf(member.name) !== undefined &&
    (member.modifiers?.length ?? 0) === 0 &&
    plainParameters(member.parameters)
  );
}

/** A local class whose instances are only used in immediate own field reads does not escape. */
function fieldReadOfNew(use: Identifier, fields: ReadonlySet<string>): boolean {
  const made = use.parent;
  if (!isNewExpression(made) || made.expression !== use) return false;
  if (!framedQuietInputs(made.arguments ?? [], NO_NATIVE)) return false;
  const member = made.parent;
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    member.expression !== made
  )
    return false;
  const name = frameMemberName(member);
  return name !== undefined && fields.has(name);
}

/** A local declaration without heritage, decorators, or other constructor forms. */
function quietOwningClass(owner: ConstructorDeclaration): ClassDeclaration | undefined {
  const declared = owner.parent;
  if (
    !isClassDeclaration(declared) ||
    declared.name === undefined ||
    !isBlock(declared.parent) ||
    declared.heritageClauses !== undefined ||
    (declared.modifiers?.length ?? 0) > 0 ||
    (owner.modifiers?.length ?? 0) > 0 ||
    !plainParameters(owner.parameters)
  )
    return undefined;
  return declared;
}

/** The constructor dispatches before running any other work or exposing its receiver. */
function soleConstructorCall(owner: ConstructorDeclaration, call: CallExpression): boolean {
  const statements = owner.body?.statements;
  const first = statements?.[0];
  return (
    first !== undefined &&
    statements?.length === 1 &&
    isExpressionStatement(first) &&
    unwrapped(first.expression) === call &&
    framedQuietInputs(call.arguments, NO_NATIVE)
  );
}

/** Suppress a possible store only for a closed dispatch to the owning class's quiet method. */
export function quietInstanceMutator(
  call: CallExpression,
  owner: Node | undefined,
  method: string | undefined,
): boolean {
  if (method === undefined || owner === undefined || !isConstructorDeclaration(owner)) return false;
  const declared = quietOwningClass(owner);
  if (declared?.name === undefined || !soleConstructorCall(owner, call)) return false;
  const fields = quietFields(declared, owner, method);
  if (fields === undefined) return false;
  const scope = declared.parent;
  const uses = referencesOf({ name: declared.name, declaration: declared, scope });
  return uses.length > 0 && uses.every((use) => fieldReadOfNew(use, fields));
}
