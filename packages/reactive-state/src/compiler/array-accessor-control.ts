import {
  type BinaryExpression,
  type Expression,
  type ForStatement,
  type Identifier,
  isBinaryExpression,
  isBlock,
  isCaseBlock,
  isCaseClause,
  isCatchClause,
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isExpression,
  isConditionalExpression,
  isComputedPropertyName,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  type ObjectLiteralElementLike,
  isDefaultClause,
  isDoStatement,
  isConstructorDeclaration,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isIdentifier,
  isIfStatement,
  isLiteralExpression,
  isObjectLiteralExpression,
  isArrayLiteralExpression,
  isNewExpression,
  isNonNullExpression,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isSwitchStatement,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isTryStatement,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isVoidExpression,
  isWhileStatement,
  type Node,
  type VariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import {
  accessorCatchChildren,
  accessorDoChildren,
  accessorExpressionMayThrow,
  type AccessorVisit,
  accessorStatements,
  accessorSwitchChildren,
  switchMaySkipBinding,
  accessorTryChildren,
} from './array-accessor-completion.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantInitializer, constantOrigin, framedCondition } from './framed-sources.ts';
import { definedExpressions } from './held-class-methods.ts';
import { metadataCallee } from './input-callees.ts';
import { isBlockScoped } from './scope.ts';
import { disposes } from './write-handed-syntax.ts';

/** A known condition selects its arm. Either possible arm of an unknown condition can be skipped. */
function branches(
  condition: Expression,
  yes: Node,
  no: Node | undefined,
  visit: AccessorVisit,
): void {
  visit(condition, true);
  const taken = framedCondition(condition);
  if (taken !== false) visit(yes, taken === true);
  if (no !== undefined && taken !== true) visit(no, taken === false);
}

const LOGICAL: ReadonlyMap<SyntaxKind, 'truthy' | 'falsy' | 'nullish'> = new Map([
  [SyntaxKind.AmpersandAmpersandEqualsToken, 'truthy'],
  [SyntaxKind.AmpersandAmpersandToken, 'truthy'],
  [SyntaxKind.BarBarEqualsToken, 'falsy'],
  [SyntaxKind.BarBarToken, 'falsy'],
  [SyntaxKind.QuestionQuestionEqualsToken, 'nullish'],
  [SyntaxKind.QuestionQuestionToken, 'nullish'],
]);

/** Commas evaluate both operands in order. Logical operators may skip the right operand. */
function binaryChildren(node: BinaryExpression, visit: AccessorVisit): void {
  const kind = node.operatorToken.kind;
  const test = LOGICAL.get(kind);
  if (test === undefined) {
    const pattern =
      kind === SyntaxKind.EqualsToken &&
      (isArrayLiteralExpression(node.left) || isObjectLiteralExpression(node.left));
    const [first, next] = pattern ? [node.right, node.left] : [node.left, node.right];
    visit(first, true);
    visit(next, true, binaryOperandMayThrow(first, kind, pattern));
    return;
  }
  let take: boolean | undefined;
  if (test === 'nullish') take = nullish(node.left);
  else {
    const truth = framedCondition(node.left);
    if (truth !== undefined) take = truth === (test === 'truthy');
  }
  visit(node.left, true);
  if (take !== false) visit(node.right, take === true);
}

function binaryOperandMayThrow(first: Expression, kind: SyntaxKind, pattern: boolean): boolean {
  if (kind === SyntaxKind.CommaToken) return initializerMayThrow(first);
  return !pattern && kind === SyntaxKind.EqualsToken
    ? referenceMayThrow(first)
    : accessorTargetMayThrow(first);
}

/** Forming a simple assignment reference evaluates its receiver and key before the right operand. */
function referenceMayThrow(target: Expression): boolean {
  const at = unwrapped(target);
  if (isIdentifier(at)) return false;
  if (isPropertyAccessExpression(at)) return accessorTargetMayThrow(at.expression);
  if (isElementAccessExpression(at))
    return accessorTargetMayThrow(at.expression) || accessorTargetMayThrow(at.argumentExpression);
  return accessorTargetMayThrow(at);
}

/** Written values determine which side of nullish coalescing is reachable. */
function nullish(left: Expression): boolean | undefined {
  const value = constantOrigin(left) ?? unwrapped(left);
  if (
    value.kind === SyntaxKind.NullKeyword ||
    isVoidExpression(value) ||
    globalPathOf(value)?.join('.') === 'undefined'
  )
    return true;
  if (
    isLiteralExpression(value) ||
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword
  )
    return false;
  return undefined;
}

type Reach = 'always' | 'possible' | 'never';
const CHAINS = new WeakMap<Node, Reach>();

function chainLink(node: Node) {
  return (
    isCallExpression(node) ||
    isPropertyAccessExpression(node) ||
    isElementAccessExpression(node) ||
    isNonNullExpression(node)
  );
}

/** Parentheses end an optional chain. Each uninterrupted link shares earlier short-circuit decisions. */
export function accessorChainReach(node: Node): Reach {
  let at = node;
  const path = [];
  let reach: Reach = 'always';
  while (chainLink(at)) {
    const known = CHAINS.get(at);
    if (known !== undefined) {
      reach = known;
      break;
    }
    path.push(at);
    at = at.expression;
  }
  for (const step of path.toReversed()) {
    if (reach !== 'never' && !isNonNullExpression(step) && step.questionDotToken !== undefined) {
      const skip = nullish(step.expression);
      if (skip === true) reach = 'never';
      else if (skip === undefined) reach = 'possible';
    }
    CHAINS.set(step, reach);
  }
  return reach;
}

const TARGET_THROWS = new WeakMap<Expression, boolean>();

/** Reading the target precedes argument evaluation and may invoke application code. */
export function accessorTargetMayThrow(target: Expression): boolean {
  const value = unwrapped(target);
  const known = TARGET_THROWS.get(value);
  if (known !== undefined) return known;
  const throws = targetMayThrow(value);
  TARGET_THROWS.set(value, throws);
  return throws;
}

function targetMayThrow(value: Expression): boolean {
  if (isIdentifier(value)) return targetInDeadZone(value);
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value))
    return accessorExpressionMayThrow(value);
  if (isElementAccessExpression(value) && accessorExpressionMayThrow(value.argumentExpression))
    return true;
  if (!ownReceiverReady(value.expression)) return true;
  const known = metadataCallee(value);
  return known === undefined || !isAnswering(known);
}

/** Plain name reads retain their existing proof unless a local lexical binding is still initializing. */
function targetInDeadZone(name: Identifier, declared = frameDeclarationOf(name)): boolean {
  if (declared === undefined) return false;
  const lexical =
    isVariableDeclaration(declared) &&
    isVariableDeclarationList(declared.parent) &&
    isBlockScoped(declared.parent);
  if (!lexical && !isClassDeclaration(declared)) return false;
  if (declared.end > name.pos) return executionOwner(declared) === executionOwner(name);
  const statement = lexical ? declared.parent.parent : declared;
  if (!isVariableStatement(statement) && !isClassDeclaration(statement)) return false;
  const clause = statement.parent;
  return (
    (isCaseClause(clause) || isDefaultClause(clause)) &&
    executionOwner(declared) === executionOwner(name) &&
    switchMaySkipBinding(clause, name)
  );
}

/** A literal's own member can be read directly after its immutable receiver is initialized. */
function ownReceiverReady(expression: Expression): boolean {
  const receiver = unwrapped(expression);
  if (isObjectLiteralExpression(receiver)) return !accessorExpressionMayThrow(receiver);
  if (!isIdentifier(receiver)) return false;
  const initializer = constantInitializer(receiver);
  if (initializer === undefined || !isObjectLiteralExpression(unwrapped(initializer))) return false;
  const declared = frameDeclarationOf(receiver);
  return (
    declared !== undefined &&
    declared.end <= receiver.pos &&
    executionOwner(declared) === executionOwner(receiver)
  );
}

/** The receiver is evaluated before testing it; call arguments and element keys can be skipped. */
function chainChildren(node: Node, visit: AccessorVisit): boolean {
  if (!chainLink(node)) return false;
  visit(node.expression, true);
  const reach = accessorChainReach(node);
  if (reach === 'never') return true;
  const certain = reach === 'always';
  if (isCallExpression(node)) {
    visitInvocationArguments(node.arguments, node.expression, visit, certain);
    return true;
  }
  node.forEachChild((child) => {
    if (child !== node.expression)
      visit(
        child,
        certain,
        isElementAccessExpression(node) && accessorTargetMayThrow(node.expression),
      );
  });
  return true;
}

function visitInvocationArguments(
  args: readonly Expression[],
  target: Expression,
  visit: AccessorVisit,
  certain = true,
): void {
  if (args.length === 0) return;
  visitInOrder(args, visit, accessorExpressionMayThrow, {
    certain,
    earlierMayThrow: accessorTargetMayThrow(target),
  });
}

/** Later operands can be skipped by a throw during an earlier evaluated operand. */
function visitInOrder<T extends Node>(
  children: readonly T[],
  visit: AccessorVisit,
  mayThrow: (child: T) => boolean,
  {
    certain = true,
    earlierMayThrow = false,
  }: {
    readonly certain?: boolean;
    readonly earlierMayThrow?: boolean;
  } = {},
): void {
  let afterPossibleThrow = earlierMayThrow;
  for (const child of children) {
    visit(child, certain, afterPossibleThrow);
    afterPossibleThrow ||= mayThrow(child);
  }
}

/** Arguments, array elements and declarators evaluate in source order. */
function orderedChildren(node: Node, visit: AccessorVisit): boolean {
  if (isNewExpression(node)) {
    visit(node.expression, true);
    if (node.arguments !== undefined)
      visitInvocationArguments(node.arguments, node.expression, visit);
    return true;
  }
  if (isTaggedTemplateExpression(node)) {
    visit(node.tag, true);
    visit(node.template, true, accessorTargetMayThrow(node.tag));
    return true;
  }
  if (isTemplateExpression(node)) {
    const tagged = isTaggedTemplateExpression(node.parent);
    visitInOrder(node.templateSpans, visit, (span) => {
      return (
        accessorExpressionMayThrow(span.expression) ||
        (!tagged && !framedQuietPrimitive(span.expression))
      );
    });
    return true;
  }
  if (isObjectLiteralExpression(node)) {
    visitInOrder(node.properties, visit, propertyMayThrow);
    return true;
  }
  if (isPropertyAssignment(node) && isComputedPropertyName(node.name)) {
    visit(node.name, true);
    visit(node.initializer, true, !framedQuietPrimitive(node.name.expression));
    return true;
  }
  if (isArrayLiteralExpression(node)) {
    visitInOrder(
      node.elements,
      visit,
      (element) => !isOmittedExpression(element) && accessorExpressionMayThrow(element),
    );
    return true;
  }
  if (isVariableDeclarationList(node)) {
    visitInOrder(node.declarations, visit, declarationMayThrow);
    return true;
  }
  return false;
}

function declarationMayThrow(declaration: VariableDeclaration): boolean {
  const { name, initializer } = declaration;
  if (!isIdentifier(name) || initializerMayThrow(initializer)) return true;
  return initializer !== undefined && disposes(declaration) && nullish(initializer) !== true;
}

/** A read in the declaration's own execution scope can establish that the binding is initialized. */
function initializerMayThrow(expression: Expression | undefined): boolean {
  if (expression === undefined) return false;
  const value = unwrapped(expression);
  if (!isIdentifier(value)) return accessorExpressionMayThrow(value);
  const declared = frameDeclarationOf(value);
  return (
    declared === undefined ||
    executionOwner(declared) !== executionOwner(value) ||
    (isParameterDeclaration(declared) && declared.end > value.pos) ||
    targetInDeadZone(value, declared)
  );
}

/** An initializer can prevent even the first condition from being evaluated. */
function forChildren(node: ForStatement, visit: AccessorVisit): void {
  const { initializer, condition, statement, incrementor } = node;
  if (initializer !== undefined) visit(initializer, true);
  const initializerThrows =
    initializer !== undefined &&
    (isVariableDeclarationList(initializer)
      ? initializer.declarations.some((declaration) => declarationMayThrow(declaration))
      : !isExpression(initializer) || initializerMayThrow(initializer));
  if (condition !== undefined) {
    visit(condition, true, initializerThrows);
    if (framedCondition(condition) === false) return;
  }
  visit(statement, false);
  if (incrementor !== undefined) visit(incrementor, false);
}

/** A member name and its initializer run before evaluation of the next literal property. */
function propertyMayThrow(property: ObjectLiteralElementLike): boolean {
  if (isSpreadAssignment(property)) return true;
  if (isComputedPropertyName(property.name) && !framedQuietPrimitive(property.name.expression))
    return true;
  if (isShorthandPropertyAssignment(property))
    return !isIdentifier(property.name) || accessorTargetMayThrow(property.name);
  return isPropertyAssignment(property) && accessorExpressionMayThrow(property.initializer);
}

/** Loop bodies and switch clauses may never execute when their enclosing node runs. */
function certainChild(node: Node, child: Node): boolean {
  if (isForOfStatement(node) || isForInStatement(node)) return child === node.expression;
  return !isCaseBlock(node);
}

/** Only evaluated children contribute installations. Possible paths carry incomplete execution. */
export function accessorExecutionChildren(node: Node, visit: AccessorVisit): void {
  if (isAnswering(node) || isConstructorDeclaration(node) || isSetAccessorDeclaration(node)) {
    for (const definition of definedExpressions(node)) visit(definition, true);
    return;
  }
  if (isDoStatement(node)) {
    accessorDoChildren(node, visit);
    return;
  }
  if (isForStatement(node)) {
    forChildren(node, visit);
    return;
  }
  if (isWhileStatement(node)) {
    branches(node.expression, node.statement, undefined, visit);
    return;
  }
  if (isIfStatement(node)) {
    branches(node.expression, node.thenStatement, node.elseStatement, visit);
    return;
  }
  if (isConditionalExpression(node)) {
    branches(node.condition, node.whenTrue, node.whenFalse, visit);
    return;
  }
  if (isBinaryExpression(node)) {
    binaryChildren(node, visit);
    return;
  }
  if (chainChildren(node, visit) || orderedChildren(node, visit)) return;
  if (isTryStatement(node)) {
    accessorTryChildren(node, visit);
    return;
  }
  if (isCatchClause(node)) {
    accessorCatchChildren(node, visit);
    return;
  }
  if (isSwitchStatement(node)) {
    accessorSwitchChildren(node, visit);
    return;
  }
  if (isBlock(node) || isSourceFile(node) || isCaseClause(node) || isDefaultClause(node)) {
    accessorStatements(node.statements, false, visit);
    return;
  }
  node.forEachChild((child) => {
    visit(child, certainChild(node, child));
  });
}
