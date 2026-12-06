import {
  type Block,
  type CallExpression,
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBlock,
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
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { keyOf } from './class-member-entries.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';

export interface ReceiverCapture {
  readonly initializer: Expression;
  /** The suffix read from this alias at its use, rather than at capture. */
  readonly suffix: number;
}

interface CapturesInBody {
  readonly initializers: ReadonlySet<Expression>;
  readonly replacements: ReadonlyMap<string, readonly number[]>;
  readonly use: Expression;
}

const CAPTURES = new WeakMap<ConstructorDeclaration, CapturesInBody | null>();
const FORMAL_CAPTURES = new WeakMap<ParameterDeclaration, CapturesInBody | null>();
const OWN_DATA = new WeakMap<ConstructorDeclaration, ReadonlySet<string> | null>();
const DIRECT_CALLS = new WeakMap<CallExpression, boolean>();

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
  const known = OWN_DATA.get(ctor);
  if (known !== undefined) return known ?? undefined;
  const fields = plainFields(ctor);
  OWN_DATA.set(ctor, fields ?? null);
  return fields;
}

function plainFields(ctor: ConstructorDeclaration): ReadonlySet<string> | undefined {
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

/** A written nonlogical assignment of fresh data can end the old value of a known own field. */
function replacedField(
  expression: Expression,
  receiverIs: (value: Expression) => boolean,
): string | undefined {
  if (!isBinaryExpression(expression) || expression.operatorToken.kind !== SyntaxKind.EqualsToken)
    return undefined;
  const left = unwrapped(expression.left);
  if (
    (!isPropertyAccessExpression(left) && !isElementAccessExpression(left)) ||
    !receiverIs(unwrapped(left.expression))
  )
    return undefined;
  return freshLiteral(expression.right) ? frameMemberName(left) : undefined;
}

function simpleOperand(value: Expression): boolean {
  return isIdentifier(unwrapped(value)) || freshLiteral(value);
}

/** A call or assignment with simple operands may contain the write through the captured alias. */
function simpleUse(expression: Expression): boolean {
  return isCallExpression(expression)
    ? expression.arguments.every((value) => simpleOperand(value))
    : isBinaryExpression(expression) &&
        expression.operatorToken.kind === SyntaxKind.EqualsToken &&
        simpleOperand(expression.right);
}

/** Scan the straight-line case once. Other operations may retain, restore or expose an old value. */
function capturesIn(ctor: ConstructorDeclaration): CapturesInBody | undefined {
  const known = CAPTURES.get(ctor);
  if (known !== undefined) return known ?? undefined;
  const fields = ownDataFields(ctor);
  const found =
    fields === undefined || ctor.body === undefined
      ? undefined
      : captureStatements(ctor.body, (expression) => {
          const field = replacedField(expression, (each) => each.kind === SyntaxKind.ThisKeyword);
          return field !== undefined && fields.has(field) ? field : undefined;
        });
  CAPTURES.set(ctor, found ?? null);
  return found;
}

function captureInitializer(statement: Node): Expression | undefined {
  if (!isVariableStatement(statement)) return undefined;
  const [declaration] = statement.declarationList.declarations;
  return statement.declarationList.declarations.length === 1 ? declaration?.initializer : undefined;
}

function captureStatements(
  body: Block,
  replaces: (expression: Expression) => string | undefined,
): CapturesInBody | undefined {
  const initializers = new Set<Expression>();
  const replacements = new Map<string, number[]>();
  let use: Expression | undefined;
  for (const statement of body.statements) {
    if (!isExpressionStatement(statement)) {
      const initializer = captureInitializer(statement);
      if (initializer === undefined) return undefined;
      initializers.add(initializer);
      continue;
    }
    const expression = unwrapped(statement.expression);
    const field = replaces(expression);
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
  return (
    isConstructorDeclaration(scope) && detachedIn(path, captures, expression, capturesIn(scope))
  );
}

function detachedIn(
  path: readonly (string | undefined)[],
  captures: readonly ReceiverCapture[],
  expression: Expression,
  statements: CapturesInBody | undefined,
): boolean {
  const [field] = path;
  if (
    statements === undefined ||
    field === undefined ||
    captures.length === 0 ||
    path.includes(undefined) ||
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

interface PassedCapture {
  readonly ctor: ConstructorDeclaration;
  readonly call: CallExpression;
  readonly parameter: ParameterDeclaration;
}

/** The direct constructor invocation has no earlier receiver escape and passes quiet operands. */
function directConstructorCall(ctor: ConstructorDeclaration, call: CallExpression): boolean {
  const known = DIRECT_CALLS.get(call);
  if (known !== undefined) return known;
  const statements = ctor.body?.statements;
  const [only] = statements ?? [];
  const direct =
    statements?.length === 1 &&
    only !== undefined &&
    isExpressionStatement(only) &&
    unwrapped(only.expression) === call &&
    isIdentifier(unwrapped(call.expression)) &&
    call.arguments.every(
      (argument) => unwrapped(argument).kind === SyntaxKind.ThisKeyword || simpleOperand(argument),
    );
  DIRECT_CALLS.set(call, direct);
  return direct;
}

function formalCaptures(parameter: ParameterDeclaration): CapturesInBody | undefined {
  const known = FORMAL_CAPTURES.get(parameter);
  if (known !== undefined) return known ?? undefined;
  const owner = parameter.parent;
  const body = isAnswering(owner) ? owner.body : undefined;
  const statements =
    body !== undefined && isBlock(body)
      ? captureStatements(body, (expression) => {
          return replacedField(
            expression,
            (each) => isIdentifier(each) && frameDeclarationOf(each) === parameter,
          );
        })
      : undefined;
  FORMAL_CAPTURES.set(parameter, statements ?? null);
  return statements;
}

/** A passed receiver uses the same capture proof once both its own fields and formal are known. */
export function detachedPassedReceiver(
  path: readonly (string | undefined)[],
  captures: readonly ReceiverCapture[],
  expression: Expression,
  { ctor, call, parameter }: PassedCapture,
): boolean {
  if (!directConstructorCall(ctor, call)) return false;
  const fields = ownDataFields(ctor);
  const statements = formalCaptures(parameter);
  if (fields === undefined || statements === undefined) return false;
  for (const key of statements.replacements.keys()) if (!fields.has(key)) return false;
  return detachedIn(path, captures, expression, statements);
}
