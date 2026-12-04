import {
  type CallExpression,
  type Expression,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  type MethodDeclaration,
  type Node,
  type ObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import {
  sourceArrayFunction,
  writtenArrayFunction,
  writtenArrayKey,
} from './framed-array-functions.ts';
import { arrayIdentity } from './framed-array-identity.ts';
import { type FrameBinding, frameMemberName } from './framed-bindings.ts';
import { constantValue } from './numbers.ts';

/**
 * The own method a statement before a call installs on an array in place of the language's, as the
 * code writes it: an assignment, `Object.assign`, `Object.defineProperty` or `defineProperties` of
 * the array the call is of, by the statements of the call's own block, the last first — and a
 * deletion, which gives the language's back. The base read this of its arrays' texts, and reads now
 * only whether a file may give any array a method of a name (`arrayMethodMayBeOverridden`): the
 * fresh readings (`fresh-selections.ts`) keep it, to follow the function that is installed.
 */

const OWN_METHODS = new Set([
  'at',
  'concat',
  'copyWithin',
  'every',
  'fill',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flat',
  'flatMap',
  'forEach',
  'join',
  'map',
  'pop',
  'reduce',
  'reduceRight',
  'reverse',
  'shift',
  'slice',
  'some',
  'sort',
  'splice',
  'toReversed',
  'toSorted',
  'toSpliced',
  'toString',
  'with',
]);
const ACCESSOR_KEYS = new Set(['get', 'set']);

export interface ArrayMethodOverride {
  readonly own: boolean;
  readonly value?: Expression | MethodDeclaration;
}

type OwnMethods = Map<string, ArrayMethodOverride>;

/** The last source-written override, with its value retained for result-sensitive selectors. */
export function arrayMethodOverride(
  receiver: Expression,
  method: string,
  call: Node,
): ArrayMethodOverride | undefined {
  return ownMethods(receiver, call).get(method);
}

/** Prior direct writes and native object mutators share one lexical array identity. */
function ownMethods(receiver: Expression, call: Node): OwnMethods {
  const own: OwnMethods = new Map();
  const root = arrayIdentity(receiver);
  if (root === undefined) return own;
  let statement = call;
  while (!isSourceFile(statement.parent) && !isBlock(statement.parent))
    statement = statement.parent;
  for (const before of statement.parent.statements) {
    if (before === statement) break;
    if (!isExpressionStatement(before)) continue;
    const assignment = ownMethodAssignment(before.expression, root);
    if (assignment !== undefined) own.set(assignment.key, assignment);
    callMethodWrites(before.expression, root, own);
    deletedMethod(before.expression, root, own);
  }
  return own;
}

/** A completed deletion reveals an inherited method; an opaque key may remove either proof. */
function deletedMethod(node: Expression, root: FrameBinding, own: OwnMethods): void {
  if (!isDeleteExpression(node)) return;
  const member = unwrapped(node.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return;
  if (arrayIdentity(member.expression) !== root) return;
  const key = frameMemberName(member);
  if (key === undefined) forgetMethods(own);
  else if (OWN_METHODS.has(key)) own.set(key, { own: false });
}

/** Native object mutators replace own methods in source order, retaining unknown writes as unknown. */
function callMethodWrites(node: Expression, root: FrameBinding, own: OwnMethods): void {
  if (!isCallExpression(node)) return;
  const target = node.arguments[0];
  if (target === undefined || arrayIdentity(target) !== root) return;
  const path = globalPathOf(unwrapped(node.expression))?.join('.');
  if (path === undefined) return;
  switch (path) {
    case 'Object.assign': {
      for (const source of node.arguments.slice(1)) assignMethods(source, own);
      break;
    }
    case 'Object.defineProperty': {
      defineMethod(node, own);
      break;
    }
    case 'Object.defineProperties': {
      const descriptors = node.arguments[1];
      const value = descriptors === undefined ? undefined : unwrapped(descriptors);
      if (value !== undefined && isObjectLiteralExpression(value)) descriptorMethods(value, own);
      else forgetMethods(own);
      break;
    }
    default: {
      break;
    }
  }
}

/** Each source's last explicitly written field wins; an unknown source may restore native methods. */
function assignMethods(source: Expression, own: OwnMethods): void {
  const value = unwrapped(source);
  if (!isObjectLiteralExpression(value)) {
    forgetMethods(own);
    return;
  }
  for (const property of value.properties) {
    if (isSpreadAssignment(property)) {
      forgetMethods(own);
      continue;
    }
    const key = writtenArrayKey(property.name);
    if (key === undefined) forgetMethods(own);
    else if (OWN_METHODS.has(key)) {
      own.set(key, propertyOverride(property));
    }
  }
}

/** A written own method or callable value, with unknown entries kept unproven. */
function propertyOverride(property: Node): ArrayMethodOverride {
  if (isMethodDeclaration(property)) return { own: true, value: property };
  if (!isPropertyAssignment(property)) return { own: false };
  return { own: knownNonNative(property.initializer), value: property.initializer };
}

/** One statically named data descriptor, including restoration to the native implementation. */
function defineMethod(call: CallExpression, own: OwnMethods): void {
  const keyNode = call.arguments[1];
  const key = keyNode === undefined ? undefined : constantValue(keyNode);
  if (typeof key !== 'string') {
    forgetMethods(own);
    return;
  }
  if (OWN_METHODS.has(key)) own.set(key, descriptorFunction(call.arguments[2]));
}

/** Object.defineProperties selects each descriptor by its written property name. */
function descriptorMethods(descriptors: ObjectLiteralExpression, own: OwnMethods): void {
  for (const property of descriptors.properties) {
    if (isSpreadAssignment(property)) {
      forgetMethods(own);
      continue;
    }
    const key = writtenArrayKey(property.name);
    if (key === undefined) forgetMethods(own);
    else if (OWN_METHODS.has(key)) {
      own.set(
        key,
        isPropertyAssignment(property) ? descriptorFunction(property.initializer) : { own: false },
      );
    }
  }
}

/** A written value function proves a custom implementation; getters and unknown values do not. */
function descriptorFunction(descriptor: Expression | undefined): ArrayMethodOverride {
  if (descriptor === undefined) return { own: false };
  const value = unwrapped(descriptor);
  if (!isObjectLiteralExpression(value)) return { own: false };
  let custom: ArrayMethodOverride = { own: false };
  for (const property of value.properties) {
    if (isSpreadAssignment(property)) custom = { own: false };
    else {
      const key = writtenArrayKey(property.name);
      if (key === undefined || ACCESSOR_KEYS.has(key)) custom = { own: false };
      else if (key === 'value')
        custom = isPropertyAssignment(property)
          ? { own: knownNonNative(property.initializer), value: property.initializer }
          : { own: false };
    }
  }
  return custom;
}

/** An opaque write can replace either method and therefore removes a proof of a custom method. */
function forgetMethods(own: OwnMethods): void {
  for (const method of OWN_METHODS) own.set(method, { own: false });
}

/** One direct assignment to the native method selected by a call. */
function ownMethodAssignment(
  node: Node,
  root: FrameBinding,
): (ArrayMethodOverride & { readonly key: string }) | undefined {
  if (!isBinaryExpression(node) || node.operatorToken.kind !== SyntaxKind.EqualsToken)
    return undefined;
  const member = unwrapped(node.left);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const key = frameMemberName(member);
  if (key === undefined || !OWN_METHODS.has(key) || arrayIdentity(member.expression) !== root)
    return undefined;
  return {
    key,
    own: sourceArrayFunction(node.right) || knownNonNative(node.right),
    value: node.right,
  };
}

/** A written non-callable join makes native toString fall back to the ordinary object tag. */
function knownNonNative(expression: Expression): boolean {
  const value = unwrapped(expression);
  return (
    writtenArrayFunction(value) ||
    constantValue(value) !== undefined ||
    value.kind === SyntaxKind.NullKeyword ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword ||
    globalPathOf(value)?.join('.') === 'undefined'
  );
}
