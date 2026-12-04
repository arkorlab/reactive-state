import {
  type BinaryExpression,
  type CallExpression,
  type Expression,
  type Identifier,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { arrayCandidatesBefore, literalArrayBinding } from './framed-array-elements.ts';
import { arrayIdentity } from './framed-array-identity.ts';
import { arrayIntegerBound } from './framed-array-index.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { borrowedArrayMutation, type ArrayMutation } from './framed-array-mutators.ts';
import { literalArrayElements } from './framed-array-slots.ts';
import { type FrameBinding, frameMemberName } from './framed-bindings.ts';
import { definiteHolderChangeBefore } from './framed-held-members.ts';
import { mutatorInvocation } from './framed-mutator-calls.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { methodMayBeOverridden } from './framed-overridden-methods.ts';
import { repeatedFrameRead } from './framed-writes.ts';
import { readsBinding } from './scope.ts';

const NATIVE = new Set(['Array', 'Array.prototype', 'Function', 'Reflect']);
type Operation = BinaryExpression | CallExpression;

/** A straight-line sequence of native removals retains only surviving iterator slots. */
export function remainingArrayEntries(
  holder: Identifier,
  limit: number,
): readonly Expression[] | undefined {
  const root = literalArrayBinding(holder);
  if (root?.initializer === undefined || arrayIdentity(holder) === undefined) return undefined;
  const initial = literalArrayElements(root.initializer);
  if (initial === undefined || initial.length > limit) return undefined;
  const operations = entryOperations(holder, root);
  if (operations === undefined) return undefined;
  const entries = [...initial];
  for (const operation of operations) {
    if (isBinaryExpression(operation)) {
      const member = unwrapped(operation.left);
      if (!isElementAccessExpression(member)) return undefined;
      const key = frameMemberName(member);
      const index = Number(key);
      if (!Number.isSafeInteger(index) || index < 0 || index >= limit || String(index) !== key)
        return undefined;
      entries[index] = operation.right;
    } else if (!applyMutation(operation, entries, limit)) return undefined;
  }
  return entries.filter((entry) => entry !== undefined);
}

/** Whole-array aliases and definite writes must account for all earlier uses. */
function entryOperations(holder: Identifier, root: FrameBinding): readonly Operation[] | undefined {
  const owner = executionOwner(holder);
  if (executionOwner(root) !== owner) return undefined;
  const operations = new Set<Operation>();
  for (const node of arrayCandidatesBefore(root, holder)) {
    if (
      node === holder ||
      !isIdentifier(node) ||
      !readsBinding(node) ||
      literalArrayBinding(node) !== root
    )
      continue;
    const parent = node.parent;
    if (
      isVariableDeclaration(parent) &&
      (parent.name === node ||
        (parent.initializer === node &&
          isIdentifier(parent.name) &&
          arrayIdentity(parent.name) !== undefined))
    )
      continue;
    const operation = entryOperation(node);
    if (
      operation === undefined ||
      !definiteHolderChangeBefore(operation, holder) ||
      repeatedFrameRead(operation, holder, root, owner)
    )
      return undefined;
    operations.add(operation);
  }
  return [...operations].toSorted((left, right) => left.end - right.end);
}

/** Every prior use must be an understood assignment, native call or whole-array alias. */
function entryOperation(name: Identifier): Operation | undefined {
  const member = name.parent;
  if (isCallExpression(member) && borrowedArrayMutation(member)?.receiver === name) return member;
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  if (member.expression !== name) return undefined;
  const operation = member.parent;
  if (isCallExpression(operation) && operation.expression === member) return operation;
  return isBinaryExpression(operation) &&
    operation.left === member &&
    operation.operatorToken.kind === SyntaxKind.EqualsToken
    ? operation
    : undefined;
}

/** Apply only native operations whose complete effect on positions is known. */
function applyMutation(
  call: CallExpression,
  entries: (Expression | undefined)[],
  limit: number,
): boolean {
  const selected = mutationOf(call);
  if (
    selected === undefined ||
    selected.unknownList !== undefined ||
    !unchangedNativeBind(call.expression, call, NATIVE, { members: true })
  )
    return false;
  const { method, given } = selected;
  if (given.some((argument) => isSpreadElement(argument)) || given.length + entries.length > limit)
    return false;
  switch (method) {
    case 'shift': {
      entries.shift();
      return true;
    }
    case 'pop': {
      entries.pop();
      return true;
    }
    case 'reverse': {
      entries.reverse();
      return true;
    }
    case 'push': {
      entries.push(...given);
      return true;
    }
    case 'unshift': {
      entries.unshift(...given);
      return true;
    }
    case 'splice': {
      if (given.length === 0) return true;
      const start = arrayIntegerBound(given[0], 0);
      const count = given.length === 1 ? entries.length : arrayIntegerBound(given[1], 0);
      if (start === undefined || count === undefined) return false;
      entries.splice(start, count, ...given.slice(2));
      return true;
    }
    default: {
      return false;
    }
  }
}

function mutationOf(call: CallExpression): ArrayMutation | undefined {
  const borrowed = borrowedArrayMutation(call);
  if (borrowed !== undefined) return borrowed;
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const method = frameMemberName(member);
  return method === undefined ||
    methodMayBeOverridden(call.getSourceFile(), method, mutatorInvocation)
    ? undefined
    : { method, receiver: member.expression, given: call.arguments };
}
