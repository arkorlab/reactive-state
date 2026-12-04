import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isExpression,
  isExpressionStatement,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isPropertyAccessExpression,
  isElementAccessExpression,
  isSourceFile,
  isTypeNode,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedArgumentAt, type SelectedArgument } from './cross-call-arguments.ts';
import { declarationOf } from './framed.ts';
import { readsBinding } from './scope.ts';
import type { Keys } from './write-declarations.ts';
import { membersGiven } from './write-members.ts';
import { methodOf } from './written.ts';

/** A source function invoked through `call`, `apply` or `Reflect.apply`, and its explicit receiver. */
export interface BorrowedCall {
  readonly source: Expression;
  readonly receiver: Expression;
  readonly sourceKeys: Keys;
  readonly receiverKeys: Keys;
  readonly caller?: CallExpression;
}

/** The first candidate suffices for caller identity and method-name checks, never write attribution. */
export function borrowedCallOf(call: CallExpression): BorrowedCall | undefined {
  return borrowedCallsOf(call)[0];
}

/** Explicit native wrapper arguments, expanding known tuples and retaining uncertain element origins. */
export function borrowedCallsOf(call: CallExpression): readonly BorrowedCall[] {
  const target = borrowedCalleeOf(call);
  if (target === undefined) return [];
  const receivers = borrowedArgumentAt(call, target.receiverSlot);
  return target.sources.flatMap((source) => {
    return receivers.map((receiver) => {
      return {
        source: source.value,
        sourceKeys: source.keys,
        receiver: receiver.value,
        receiverKeys: receiver.keys,
      };
    });
  });
}

/** The wrapped callable can be known even if the optional explicit receiver is omitted. */
export function borrowedCalleeOf(call: CallExpression):
  | {
      readonly sources: readonly SelectedArgument[];
      readonly receiverSlot: number;
    }
  | undefined {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply')
    return { sources: borrowedArgumentAt(call, 0), receiverSlot: 1 };
  const name = methodOf(call);
  if (
    (name !== 'call' && name !== 'apply') ||
    (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee))
  ) {
    return undefined;
  }
  return { sources: [{ value: callee.expression, keys: [] }], receiverSlot: 0 };
}

/** The lexical binding of a directly declared function; receiver methods remain unknown. */
function functionName(fn: Node): Identifier | undefined {
  if (isFunctionDeclaration(fn)) {
    return fn.name;
  }
  if (!isExpression(fn)) {
    return undefined;
  }
  const parent = fn.parent;
  return isVariableDeclaration(parent) && isIdentifier(parent.name) && parent.initializer === fn
    ? parent.name
    : undefined;
}

/** Other reads can delete or replace the own caller, or hand the function to unknown code. */
function otherCallerReads(name: Identifier, assigned: Node, call: CallExpression): boolean {
  const binding = declarationOf(name);
  const callee = unwrapped(call.expression);
  const state = { other: false };
  const visit = (node: Node): void => {
    if (
      state.other ||
      isTypeNode(node) ||
      (isFunctionDeclaration(node) && node.body === undefined) ||
      isImportDeclaration(node) ||
      isImportEqualsDeclaration(node)
    ) {
      return;
    }
    if (
      node !== name &&
      isIdentifier(node) &&
      node.text === name.text &&
      readsBinding(node) &&
      declarationOf(node) === binding &&
      node.parent !== assigned &&
      node.parent !== callee
    ) {
      state.other = true;
      return;
    }
    node.forEachChild(visit);
  };
  visit(name.getSourceFile());
  return state.other;
}

/** A sole immediate top-level assignment of a source function to the named caller. */
function callerAssigned(name: Identifier, method: string, call: CallExpression): Node | undefined {
  const given = membersGiven(name).filter(
    ({ path }) => path.length === 1 && (path[0] === method || path[0] === undefined),
  );
  const only = given.length === 1 ? given[0] : undefined;
  if (only?.path[0] !== method || only.keys.length > 0) {
    return undefined;
  }
  const value = unwrapped(only.value);
  const assignment = only.value.parent;
  if (
    (!isFunctionExpression(value) && !isArrowFunction(value)) ||
    !isBinaryExpression(assignment) ||
    assignment.operatorToken.kind !== SyntaxKind.EqualsToken
  ) {
    return undefined;
  }
  const statement = assignment.parent;
  if (
    !isExpressionStatement(statement) ||
    statement.expression !== assignment ||
    !isSourceFile(statement.parent) ||
    (statement.getSourceFile() === call.getSourceFile() && statement.end > call.pos)
  ) {
    return undefined;
  }
  return assignment.left;
}

/** A sole unconditional own caller replaces native forwarding, except with Reflect.apply. */
export function ownCallerBefore(fn: Node, call: CallExpression): boolean {
  if (globalPathOf(unwrapped(call.expression))?.join('.') === 'Reflect.apply') {
    return false;
  }
  const method = methodOf(call);
  const name = functionName(fn);
  if (name === undefined || (method !== 'call' && method !== 'apply' && method !== 'bind')) {
    return false;
  }
  const assigned = callerAssigned(name, method, call);
  if (assigned === undefined || otherCallerReads(name, assigned, call)) {
    return false;
  }
  if (name.getSourceFile() === call.getSourceFile()) {
    return true;
  }
  const callee = unwrapped(call.expression);
  const source =
    method === 'bind' && (isPropertyAccessExpression(callee) || isElementAccessExpression(callee))
      ? callee.expression
      : borrowedCallOf(call)?.source;
  return (
    source !== undefined &&
    isIdentifier(source) &&
    !otherCallerReads(source, unwrapped(call.expression), call)
  );
}
