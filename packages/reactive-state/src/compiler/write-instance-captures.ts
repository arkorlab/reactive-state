import {
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExpressionStatement,
  isIdentifier,
  isLiteralExpression,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isVariableStatement,
  type Node,
  type ObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { keyOf } from './class-member-entries.ts';
import { frameMemberName } from './framed-bindings.ts';

export interface ReceiverCapture {
  readonly initializer: Expression;
  /** The suffix read from this alias at its use, rather than at capture. */
  readonly suffix: number;
}

interface CapturesInConstructor {
  readonly initializers: ReadonlySet<Expression>;
  readonly replacements: ReadonlyMap<string, readonly number[]>;
  readonly use: Expression;
}

const CAPTURES = new WeakMap<ConstructorDeclaration, CapturesInConstructor | null>();

/** Fresh written data cannot keep a second alias to an earlier receiver field. */
function freshLiteral(expression: Expression): boolean {
  const pending = [expression];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (isArrayLiteralExpression(value)) pending.push(...value.elements);
    else if (isObjectLiteralExpression(value)) {
      const elements = literalMembers(value);
      if (elements === undefined) return false;
      pending.push(...elements);
    } else if (!literalLeaf(value)) return false;
  }
  return true;
}

function literalMembers(literal: ObjectLiteralExpression): readonly Expression[] | undefined {
  const values: Expression[] = [];
  for (const member of literal.properties) {
    if (!isPropertyAssignment(member) || isComputedPropertyName(member.name)) return undefined;
    if (keyOf(member.name) === '__proto__') return undefined;
    values.push(member.initializer);
  }
  return values;
}

function literalLeaf(value: Expression): boolean {
  return (
    isLiteralExpression(value) ||
    isOmittedExpression(value) ||
    value.kind === SyntaxKind.NullKeyword ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword
  );
}

/** Heritage and effects before the body can hand an old receiver value onward. */
function captureClass(ctor: ConstructorDeclaration): ClassLikeDeclaration | undefined {
  const declared = ctor.parent;
  if (
    (!isClassDeclaration(declared) && !isClassExpression(declared)) ||
    declared.heritageClauses !== undefined ||
    (declared.modifiers?.length ?? 0) > 0 ||
    (ctor.modifiers?.length ?? 0) > 0 ||
    !ctor.parameters.every((each) => {
      return (
        isIdentifier(each.name) &&
        each.initializer === undefined &&
        (each.modifiers?.length ?? 0) === 0
      );
    })
  )
    return undefined;
  return declared;
}

/** Initializers are new own data fields in this class, without another source of receiver aliases. */
function ownDataFields(ctor: ConstructorDeclaration): ReadonlySet<string> | undefined {
  const declared = captureClass(ctor);
  if (declared === undefined) return undefined;
  const fields = new Set<string>();
  for (const member of declared.members) {
    if (member === ctor) continue;
    if (!isMethodDeclaration(member) && !isPropertyDeclaration(member)) return undefined;
    if ((member.modifiers?.length ?? 0) > 0 || isComputedPropertyName(member.name))
      return undefined;
    if (isMethodDeclaration(member)) continue;
    const name = keyOf(member.name);
    if (name === undefined || member.initializer === undefined || !freshLiteral(member.initializer))
      return undefined;
    fields.add(name);
  }
  return fields;
}

/** A written nonlogical assignment of fresh data to an initialized own field ends its old value. */
function replacedField(expression: Expression, fields: ReadonlySet<string>): string | undefined {
  if (!isBinaryExpression(expression) || expression.operatorToken.kind !== SyntaxKind.EqualsToken)
    return undefined;
  const left = unwrapped(expression.left);
  if (
    (!isPropertyAccessExpression(left) && !isElementAccessExpression(left)) ||
    unwrapped(left.expression).kind !== SyntaxKind.ThisKeyword
  )
    return undefined;
  const name = frameMemberName(left);
  return name !== undefined && fields.has(name) && freshLiteral(expression.right)
    ? name
    : undefined;
}

/** A call or assignment with simple operands may contain the write through the captured alias. */
function simpleUse(expression: Expression): boolean {
  const quiet = (value: Expression): boolean =>
    isIdentifier(unwrapped(value)) || freshLiteral(value);
  return isCallExpression(expression)
    ? expression.arguments.every((value) => quiet(value))
    : isBinaryExpression(expression) &&
        expression.operatorToken.kind === SyntaxKind.EqualsToken &&
        quiet(expression.right);
}

/** Scan the straight-line case once. Other operations may retain, restore or expose an old value. */
function capturesIn(ctor: ConstructorDeclaration): CapturesInConstructor | undefined {
  const known = CAPTURES.get(ctor);
  if (known !== undefined) return known ?? undefined;
  const found = captureStatements(ctor);
  CAPTURES.set(ctor, found ?? null);
  return found;
}

function captureInitializer(statement: Node): Expression | undefined {
  if (!isVariableStatement(statement)) return undefined;
  const [declaration] = statement.declarationList.declarations;
  return statement.declarationList.declarations.length === 1 ? declaration?.initializer : undefined;
}

function captureStatements(ctor: ConstructorDeclaration): CapturesInConstructor | undefined {
  const fields = ownDataFields(ctor);
  if (fields === undefined || ctor.body === undefined) return undefined;
  const initializers = new Set<Expression>();
  const replacements = new Map<string, number[]>();
  let use: Expression | undefined;
  for (const statement of ctor.body.statements) {
    if (!isExpressionStatement(statement)) {
      const initializer = captureInitializer(statement);
      if (initializer === undefined) return undefined;
      initializers.add(initializer);
      continue;
    }
    const expression = unwrapped(statement.expression);
    const field = replacedField(expression, fields);
    if (field === undefined) {
      if (use !== undefined || !simpleUse(expression)) return undefined;
      use = expression;
      continue;
    }
    const earlier = replacements.get(field) ?? [];
    earlier.push(expression.pos);
    replacements.set(field, earlier);
  }
  return use === undefined ? undefined : { initializers, replacements, use };
}

/** An alias captured a value before a proved intervening replacement of its own field prefix. */
export function detachedReceiver(
  path: readonly (string | undefined)[],
  captures: readonly ReceiverCapture[],
  expression: Expression,
  scope: Node,
): boolean {
  const [field] = path;
  if (
    field === undefined ||
    captures.length === 0 ||
    path.includes(undefined) ||
    !isConstructorDeclaration(scope)
  )
    return false;
  const statements = capturesIn(scope);
  if (
    statements === undefined ||
    expression.pos < statements.use.pos ||
    expression.end > statements.use.end ||
    statements.initializers.size !== captures.length ||
    captures.some(({ initializer }) => !statements.initializers.has(initializer))
  )
    return false;
  const replacements = statements.replacements.get(field);
  return (
    replacements !== undefined &&
    captures.some(({ initializer, suffix }) => {
      return (
        suffix < path.length &&
        replacements.some((at) => initializer.end <= at && at < statements.use.pos)
      );
    })
  );
}
