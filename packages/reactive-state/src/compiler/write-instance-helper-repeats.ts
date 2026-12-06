import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  isArrowFunction,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isDeleteExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import type { InstanceHelper } from './write-instance-helper-inputs.ts';

const PLAIN = new WeakMap<ClassLikeDeclaration, boolean>();
const SIMPLE = new WeakMap<Node, boolean>();

/** These helpers only forward bindings or store an existing binding at a fixed field. */
function simpleBody(fn: Node): boolean {
  const known = SIMPLE.get(fn);
  if (known !== undefined) return known;
  const simple =
    (isArrowFunction(fn) ||
      isFunctionExpression(fn) ||
      isFunctionDeclaration(fn) ||
      isMethodDeclaration(fn)) &&
    fn.body !== undefined &&
    isBlock(fn.body) &&
    fn.parameters.every((parameter) => {
      return (
        isIdentifier(parameter.name) &&
        parameter.initializer === undefined &&
        parameter.dotDotDotToken === undefined
      );
    }) &&
    fn.body.statements.every(
      (statement) =>
        isExpressionStatement(statement) && simpleOperation(unwrapped(statement.expression)),
    );
  SIMPLE.set(fn, simple);
  return simple;
}

function binding(value: Expression): Node | undefined {
  const at = unwrapped(value);
  return isIdentifier(at) ? frameDeclarationOf(at) : undefined;
}

function simpleArgument(value: Expression): boolean {
  return unwrapped(value).kind === SyntaxKind.ThisKeyword || binding(value) !== undefined;
}

function simpleOperation(value: Expression): boolean {
  if (isCallExpression(value))
    return simpleCallee(value.expression) && value.arguments.every((at) => simpleArgument(at));
  if (!isBinaryExpression(value) || value.operatorToken.kind !== SyntaxKind.EqualsToken)
    return false;
  const left = unwrapped(value.left);
  return (
    isPropertyAccessExpression(left) &&
    (isIdentifier(left.expression) || left.expression.kind === SyntaxKind.ThisKeyword) &&
    left.name.text !== '__proto__' &&
    simpleArgument(value.right)
  );
}

function simpleCallee(expression: Expression): boolean {
  const target = unwrapped(expression);
  return (
    isIdentifier(target) ||
    (isPropertyAccessExpression(target) && target.expression.kind === SyntaxKind.ThisKeyword)
  );
}

/** Consecutive calls in one basic block see the same enclosing bindings and receiver. */
function adjacent(first: CallExpression, second: CallExpression): boolean {
  const a = first.parent;
  const b = second.parent;
  return (
    isExpressionStatement(a) &&
    isExpressionStatement(b) &&
    isBlock(a.parent) &&
    a.parent === b.parent &&
    a.end === b.pos
  );
}

function sameArguments(first: CallExpression, second: CallExpression): boolean {
  return (
    first.arguments.length === second.arguments.length &&
    first.arguments.every((value, index) => {
      const other = second.arguments[index];
      if (other === undefined) return false;
      if (unwrapped(value).kind === SyntaxKind.ThisKeyword)
        return unwrapped(other).kind === SyntaxKind.ThisKeyword;
      const selected = binding(value);
      return selected !== undefined && selected === binding(other);
    })
  );
}

function plainClass(declared: ClassLikeDeclaration): boolean {
  const cached = PLAIN.get(declared);
  if (cached !== undefined) return cached;
  const plain =
    declared.heritageClauses === undefined &&
    declared.modifiers?.some((mod) => mod.kind === SyntaxKind.Decorator) !== true &&
    declared.members.every((member) => plainMember(member));
  PLAIN.set(declared, plain);
  return plain;
}

function plainMember(member: ClassLikeDeclaration['members'][number]): boolean {
  if (isConstructorDeclaration(member)) return true;
  if (!isMethodDeclaration(member) && !isPropertyDeclaration(member)) return false;
  if (
    isComputedPropertyName(member.name) ||
    member.modifiers?.some(
      (mod) => mod.kind === SyntaxKind.AccessorKeyword || mod.kind === SyntaxKind.Decorator,
    ) === true
  )
    return false;
  return (
    !isPropertyDeclaration(member) ||
    member.initializer === undefined ||
    isArrowFunction(member.initializer) ||
    isFunctionExpression(member.initializer) ||
    framedQuietData(member.initializer)
  );
}

interface LastCall {
  readonly call: CallExpression;
  readonly fn: Node;
}

/** Reuse straight-line deliveries while the instance's data writes cannot change setter dispatch. */
interface RepeatedCalls {
  observe(node: Node, caller: InstanceHelper | undefined): void;
  entered(call: CallExpression, fn: Node | undefined, caller: InstanceHelper | undefined): boolean;
}

export function repeatedInstanceCalls(
  declared: ClassLikeDeclaration,
  own: (target: Expression, frame?: InstanceHelper) => boolean,
): RepeatedCalls {
  const previous = new Map<InstanceHelper | undefined, LastCall>();
  let stable = plainClass(declared);
  return {
    observe(node, caller) {
      if (!stable) return;
      if (isDeleteExpression(node)) stable = false;
      if (!isBinaryExpression(node)) return;
      const left = unwrapped(node.left);
      if (!isPropertyAccessExpression(left) && !isElementAccessExpression(left)) return;
      const name = frameMemberName(left);
      if (name === undefined || name === '__proto__' || !own(left.expression, caller))
        stable = false;
    },
    entered(
      call: CallExpression,
      fn: Node | undefined,
      caller: InstanceHelper | undefined,
    ): boolean {
      if (!stable) return false;
      if (fn === undefined || !simpleBody(fn)) {
        stable = false;
        return false;
      }
      const prior = previous.get(caller);
      previous.set(caller, { call, fn });
      return (
        prior?.fn === fn &&
        simpleCallee(call.expression) &&
        simpleCallee(prior.call.expression) &&
        adjacent(prior.call, call) &&
        sameArguments(prior.call, call)
      );
    },
  };
}
