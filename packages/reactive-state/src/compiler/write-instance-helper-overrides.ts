import {
  type CallExpression,
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isClassDeclaration,
  isConstructorDeclaration,
  isElementAccessExpression,
  isEmptyStatement,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isHeritageClause,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isReturnStatement,
  isSetAccessorDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { keyOf } from './class-member-entries.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { sameNode } from './write-handed-formals.ts';
import { referencesOf } from './write-handed-references.ts';

/** The class identity stays in its lexical hierarchy until the one direct construction. */
function closedClassReference(use: Identifier, scope: Node): boolean {
  const { parent } = use;
  if (isExpressionWithTypeArguments(parent)) {
    return (
      parent.expression === use &&
      isHeritageClause(parent.parent) &&
      parent.parent.token === SyntaxKind.ExtendsKeyword
    );
  }
  if (!isNewExpression(parent) || parent.expression !== use) return false;
  const read = parent.parent;
  if (
    (!isPropertyAccessExpression(read) && !isElementAccessExpression(read)) ||
    read.expression !== parent
  )
    return false;
  const returned = read.parent;
  return isReturnStatement(returned) && returned.expression === read && returned.parent === scope;
}

const CLOSED = new WeakMap<ClassLikeDeclaration, boolean>();

function closedClass(declared: ClassLikeDeclaration): boolean {
  const known = CLOSED.get(declared);
  if (known !== undefined) return known;
  const result = locallyClosedClass(declared);
  CLOSED.set(declared, result);
  return result;
}

function locallyClosedClass(declared: ClassLikeDeclaration): boolean {
  if (!isClassDeclaration(declared) || declared.name === undefined || !isBlock(declared.parent))
    return false;
  if ((declared.modifiers?.length ?? 0) > 0) return false;
  const scope = declared.parent;
  const reads = referencesOf({ name: declared.name, declaration: declared, scope });
  return reads.every((use) => closedClassReference(use, scope));
}

/** A written ordinary class cannot intercept this assignment through a matching setter. */
function plainMember(member: ClassLikeDeclaration['members'][number], key: string): boolean {
  if (isConstructorDeclaration(member)) {
    return member.parameters.every((parameter) => {
      return (
        isIdentifier(parameter.name) &&
        parameter.initializer === undefined &&
        (parameter.modifiers?.length ?? 0) === 0
      );
    });
  }
  if (isGetAccessorDeclaration(member) || isSetAccessorDeclaration(member))
    return (
      keyOf(member.name) !== undefined &&
      keyOf(member.name) !== key &&
      (member.modifiers?.length ?? 0) === 0
    );
  if (!isMethodDeclaration(member) && !isPropertyDeclaration(member)) return false;
  if (keyOf(member.name) === undefined || (member.modifiers?.length ?? 0) > 0) return false;
  return !isPropertyDeclaration(member) || plainInitializer(member.initializer);
}

function plainInitializer(initializer: Expression | undefined): boolean {
  if (initializer === undefined) return true;
  const value = unwrapped(initializer);
  return isArrowFunction(value) || isFunctionExpression(value) || framedQuietData(value);
}

function sourceBase(declared: ClassLikeDeclaration): ClassLikeDeclaration | undefined {
  const clause = declared.heritageClauses?.find(({ token }) => token === SyntaxKind.ExtendsKeyword);
  const base = clause?.types[0];
  if (base === undefined || !isExpressionWithTypeArguments(base)) return undefined;
  const { values, unresolved } = candidatesOf(base.expression);
  const [value] = values;
  return value !== undefined && !unresolved && values.length === 1 && isClassDeclaration(value)
    ? value
    : undefined;
}

function constructorStatements(declared: ClassLikeDeclaration) {
  const ctor = declared.members.find(
    (member): member is ConstructorDeclaration =>
      isConstructorDeclaration(member) && member.body !== undefined,
  );
  return ctor?.body?.statements;
}

/** A subclass running only super and one direct helper call cannot replace the installed slot. */
function uninterruptedSubclass(declared: ClassLikeDeclaration, key: string): boolean {
  const statements = constructorStatements(declared);
  if (statements === undefined) return true;
  const [superCall, helper, ...later] = statements;
  if (superCall === undefined || !isExpressionStatement(superCall) || later.length > 0)
    return false;
  const entered = unwrapped(superCall.expression);
  if (!isCallExpression(entered) || entered.expression.kind !== SyntaxKind.SuperKeyword)
    return false;
  if (helper === undefined) return true;
  if (!isExpressionStatement(helper)) return false;
  const call = unwrapped(helper.expression);
  if (!isCallExpression(call)) return false;
  const target = unwrapped(call.expression);
  return sameReceiverKey(target, key);
}

function sameReceiverKey(target: Expression, key: string): boolean {
  return (
    (isPropertyAccessExpression(target) || isElementAccessExpression(target)) &&
    unwrapped(target.expression).kind === SyntaxKind.ThisKeyword &&
    frameMemberName(target) === key
  );
}

/** No nearer prototype in the actual receiver's closed source lineage can install an accessor. */
function plainDispatch(
  receiver: ClassLikeDeclaration,
  declaring: ClassLikeDeclaration,
  key: string,
): boolean {
  const seen = new Set<ClassLikeDeclaration>();
  for (let at: ClassLikeDeclaration | undefined = receiver; at !== undefined; at = sourceBase(at)) {
    if (seen.has(at) || !closedClass(at) || at.members.some((member) => !plainMember(member, key)))
      return false;
    if (at === declaring) return true;
    if (!uninterruptedSubclass(at, key)) return false;
    seen.add(at);
  }
  return false;
}

function assignedHelper(expression: Expression, key: string): Node | undefined {
  if (!isBinaryExpression(expression) || expression.operatorToken.kind !== SyntaxKind.EqualsToken)
    return undefined;
  const target = unwrapped(expression.left);
  if (!sameReceiverKey(target, key)) return undefined;
  const value = unwrapped(expression.right);
  return isArrowFunction(value) || isFunctionExpression(value) ? value : undefined;
}

/**
 * A constructor whose only preceding work installs literal implementations definitely shadows
 * the prototype after that work. Other paths can still use the prototype candidate.
 */
export function constructorHelperOverride(
  declared: ClassLikeDeclaration,
  key: string,
  receiver: ClassLikeDeclaration,
  before?: CallExpression,
): readonly Node[] | undefined {
  if (declared.heritageClauses !== undefined) return undefined;
  const dataMethod = declared.members.some(
    (member) =>
      isMethodDeclaration(member) && member.body !== undefined && keyOf(member.name) === key,
  );
  if (!dataMethod) return undefined;
  const statements = constructorStatements(declared);
  if (statements === undefined) return undefined;
  let selected: Node | undefined;
  let reached = before === undefined;
  for (const statement of statements) {
    if (isEmptyStatement(statement)) continue;
    if (!isExpressionStatement(statement)) return undefined;
    const expression = unwrapped(statement.expression);
    if (sameNode(expression, before)) {
      reached = true;
      break;
    }
    selected = assignedHelper(expression, key);
    if (selected === undefined) return undefined;
  }
  if (selected === undefined || !reached || !plainDispatch(receiver, declared, key))
    return undefined;
  return [selected];
}
