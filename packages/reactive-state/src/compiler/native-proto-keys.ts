import {
  type CallExpression,
  type Expression,
  type NewExpression,
  type Node,
  type ObjectLiteralExpression,
  type VariableDeclaration,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadElement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import { globalPathOf } from './code-globals.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedHeldVariable, framedPrototypeWrites } from './framed-member-writes.ts';
import { nativeArrayFactoryCall } from './native-array-factory-call.ts';
import {
  inheritedErrorConstructor,
  inheritedErrorInstance,
  inheritedTypedArrayConstructor,
  TYPED_ARRAY_CONSTRUCTOR,
  TYPED_ARRAY_PROTOTYPE,
} from './native-constructor-ancestors.ts';
import { literalNativeHolders } from './native-literal-prototype.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import {
  nativeCallableInheritsFunction,
  nativeInstanceConstructor,
  nativeObjectPrototypeNamespace,
  nullPrototypeInstance,
} from './native-platform-inheritance.ts';
import { computedAccessesOf } from './native-proto-aliases.ts';
import { bindingWritten, checkedProtoKey } from './native-proto-guards.ts';
import { isClientKey } from './native-proto-inputs.ts';
import { patternLeafTargets } from './native-proto-member-writes.ts';

/**
 * A member write or mutating call two levels deep through a key the client sends,
 * `bag[key].current = id` or `bag[key].push(id)`: a key of `'__proto__'` makes `bag[key]` the
 * receiver's prototype — `Object.prototype` of a plain object, `Array.prototype` of an array,
 * `Map.prototype` of a `Map`, or the corresponding built-in prototype — which every instance of
 * that prototype in the process inherits. A key a runtime check the code shows narrows to a number,
 * to safe written texts, or to an own key of an unchanged receiver writes no prototype, nor does a
 * null-prototype object.
 */

const ARRAY_PROTOTYPE = 'Array.prototype';
const ERROR_PROTOTYPE = 'Error.prototype';
const OBJECT_PROTOTYPE = 'Object.prototype';
const PROMISE_WITH_RESOLVERS = 'Promise.withResolvers';
const ARRAY_HOLDERS: readonly string[] = [OBJECT_PROTOTYPE, 'Array', ARRAY_PROTOTYPE];
const ERROR_HOLDERS: readonly string[] = ['Error', ERROR_PROTOTYPE];
const ALL_PROTOTYPE_HOLDERS: readonly string[] = [
  ...new Set([
    ARRAY_PROTOTYPE,
    ERROR_PROTOTYPE,
    OBJECT_PROTOTYPE,
    TYPED_ARRAY_CONSTRUCTOR,
    TYPED_ARRAY_PROTOTYPE,
    ...BUILT_INS,
    ...PLATFORM_ALIKE,
  ]),
];

/** Keep the selected native prototype distinct from the constructor's own members. */
export function isNativeObjectPrototype(value: Expression, keys: readonly string[]): boolean {
  const path = nativeCallableSource(value).path;
  return path !== undefined && [...path, ...keys].join('.') === OBJECT_PROTOTYPE;
}

/**
 * The native prototypes a write may change through a key the client sends: of a member of the
 * object `receiver` names (or aliases), or of what a mutating method or native mutator changes.
 */
export function nativeProtoKeyWrites(
  node: Node,
  target: Node,
  receiver: Expression | undefined,
): readonly string[] {
  const holders = new Set<string>();
  const writtenTargets = writtenTargetsOf(node, target, receiver);
  for (const written of writtenTargets) {
    const accesses = computedAccessesOf(written);
    for (const access of accesses) {
      const key = unwrapped(access.argumentExpression);
      if (!isClientKey(key) || checkedProtoKey(key, access, node)) continue;
      for (const holder of holdersOf(access.expression)) holders.add(holder);
    }
  }
  return [...holders];
}

function writtenTargetsOf(
  node: Node,
  target: Node,
  receiver: Expression | undefined,
): readonly Expression[] {
  if (receiver !== undefined) return [receiver];
  if (!isExpression(target)) return [];
  const resolved = unwrapped(target);
  if (isCallExpression(node) || isTaggedTemplateExpression(node)) return [resolved];
  if (!isBinaryExpression(node) && !isForInStatement(node) && !isForOfStatement(node)) return [];
  const receivers: Expression[] = [];
  const leaves = patternLeafTargets(resolved);
  for (const leaf of leaves) {
    if (isPropertyAccessExpression(leaf) || isElementAccessExpression(leaf))
      receivers.push(leaf.expression);
  }
  return receivers;
}

function nativePath(node: Expression): string | undefined {
  return nativeCallableSource(unwrapped(node)).path?.join('.');
}

/**
 * The prototypes a key of `'__proto__'` reaches of what `object` holds: none of a null-prototype
 * object; the built-in prototype holder of a known native instance, literal or constructor; or
 * every native prototype holder when the receiver's prototype is not statically known.
 */
function holdersOf(object: Expression, seen = new Set<Node>()): readonly string[] {
  const value = originOf(object);
  if (seen.has(value)) return ALL_PROTOTYPE_HOLDERS;
  seen.add(value);
  if (isObjectLiteralExpression(value)) return objectLiteralHolders(value);
  if (isArrayLiteralExpression(value) || nativeArrayFactoryCall(value)) return ARRAY_HOLDERS;
  if (isNewExpression(value)) return constructedHolders(value, seen);
  if (isCallExpression(value)) return calledHolders(value, seen);
  const globalHolders = nativeGlobalHolders(value);
  if (globalHolders !== undefined) return globalHolders;
  if (isLocalFunctionName(value)) return ['Function'];
  const literalHolders = literalNativeHolders(value);
  if (literalHolders.length > 0)
    return literalHolders.includes('Array') ? ARRAY_HOLDERS : literalHolders;
  return ALL_PROTOTYPE_HOLDERS;
}

function objectLiteralHolders(value: ObjectLiteralExpression): readonly string[] {
  if (value.properties.some((each) => nullPrototype(each))) {
    return value.properties.every((each) => nullPrototype(each) || safeNullProtoEntry(each))
      ? []
      : ALL_PROTOTYPE_HOLDERS;
  }
  return value.properties.some((each) => customPrototype(each))
    ? ALL_PROTOTYPE_HOLDERS
    : [OBJECT_PROTOTYPE];
}

function constructedHolders(value: NewExpression, seen: Set<Node>): readonly string[] {
  const name = nativePath(value.expression);
  if (name === undefined || !nativeInstanceConstructor(name)) return ALL_PROTOTYPE_HOLDERS;
  if (nullPrototypeInstance(value, name)) return [];
  if (name === 'Object') return objectWrapperHolders(value.arguments ?? [], seen);
  if (name === 'Proxy') return ALL_PROTOTYPE_HOLDERS;
  if (name === 'Array') return ARRAY_HOLDERS;
  return name === 'Error' ? ERROR_HOLDERS : [name];
}

function calledHolders(value: CallExpression, seen: Set<Node>): readonly string[] {
  if (isNullObjectCreate(value)) return [];
  const calleeName = nativePath(value.expression);
  if (calleeName === 'Object') return objectWrapperHolders(value.arguments, seen);
  if (calleeName === 'Array') return ARRAY_HOLDERS;
  if (calleeName === 'Error') return ERROR_HOLDERS;
  if (calleeName === 'Function' || calleeName === 'RegExp' || calleeName === 'Symbol')
    return [calleeName];
  if (calleeName !== undefined && inheritedErrorConstructor(calleeName)) return [calleeName];
  if (calleeName === PROMISE_WITH_RESOLVERS) return [OBJECT_PROTOTYPE];
  if (calleeName?.startsWith('Promise.') === true) return ['Promise'];
  const literalHolders = literalNativeHolders(value);
  if (literalHolders.length > 0)
    return literalHolders.includes('Array') ? ARRAY_HOLDERS : literalHolders;
  return ALL_PROTOTYPE_HOLDERS;
}

function objectWrapperHolders(args: readonly Expression[], seen: Set<Node>): readonly string[] {
  if (args.length === 0) return [OBJECT_PROTOTYPE];
  const [first] = args;
  if (first === undefined || isSpreadElement(first) || args.length > 1)
    return ALL_PROTOTYPE_HOLDERS;
  const target = unwrapped(first);
  if (target.kind === SyntaxKind.NullKeyword || globalPathOf(target)?.join('.') === 'undefined')
    return [OBJECT_PROTOTYPE];
  return holdersOf(target, seen);
}

function nativeGlobalHolders(value: Expression): readonly string[] | undefined {
  const path = nativeCallableSource(value).path;
  if (path === undefined) return undefined;
  if (path.length === 1) return nativeRootGlobalHolders(path[0]);
  if (path.length === 2 && path[1] === 'prototype') return nativePrototypeGlobalHolders(path[0]);
  return undefined;
}

function nativeRootGlobalHolders(root: string | undefined): readonly string[] | undefined {
  if (root === undefined) return undefined;
  if (nativeObjectPrototypeNamespace(root)) return [OBJECT_PROTOTYPE];
  if (inheritedErrorConstructor(root)) return ['Error'];
  if (inheritedTypedArrayConstructor(root)) return [TYPED_ARRAY_CONSTRUCTOR];
  return nativeCallableInheritsFunction(root) ? ['Function'] : undefined;
}

function nativePrototypeGlobalHolders(owner: string | undefined): readonly string[] {
  if (owner === 'Object') return [];
  if (owner === undefined) return [OBJECT_PROTOTYPE];
  if (inheritedErrorInstance(owner)) return [ERROR_PROTOTYPE];
  if (inheritedTypedArrayConstructor(owner)) return [TYPED_ARRAY_PROTOTYPE];
  return [OBJECT_PROTOTYPE];
}

function isLocalFunctionName(value: Expression): boolean {
  if (!isIdentifier(value)) return false;
  const declared = frameDeclarationOf(value);
  return declared !== undefined && isFunctionDeclaration(declared);
}

function isNullObjectCreate(value: CallExpression): boolean {
  if (value.arguments.length !== 1) return false;
  const [first] = value.arguments;
  if (first === undefined || isSpreadElement(first)) return false;
  if (unwrapped(first).kind !== SyntaxKind.NullKeyword) return false;
  return nativePath(value.expression) === 'Object.create';
}

/** A whole immutable name's written value through constant aliases, else the expression itself. */
function originOf(node: Expression): Expression {
  let value = unwrapped(node);
  const seen = new Set<Node>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const selected = frameBindingOf(value);
    const binding = selected?.binding;
    if (
      binding === undefined ||
      selected?.keys.length !== 0 ||
      !isVariableDeclaration(binding) ||
      binding.initializer === undefined ||
      bindingWritten(value, binding) ||
      prototypeChanged(binding)
    )
      return value;
    value = unwrapped(binding.initializer);
  }
  return value;
}

function prototypeChanged(binding: VariableDeclaration): boolean {
  const holder = framedHeldVariable(binding);
  return framedPrototypeWrites(binding.getSourceFile()).some(
    (write) => write.holder === holder && write.path.length === 0,
  );
}

function customPrototype(entry: Node): boolean {
  return (
    isPropertyAssignment(entry) &&
    (isIdentifier(entry.name) || isStringLiteral(entry.name)) &&
    entry.name.text === '__proto__'
  );
}

function safeNullProtoEntry(entry: Node): boolean {
  const name = frameMemberName(entry);
  return name !== undefined && name !== '__proto__';
}

/** A written `__proto__: null` entry, which makes the literal one of no prototype. */
function nullPrototype(entry: Node): boolean {
  return (
    isPropertyAssignment(entry) &&
    customPrototype(entry) &&
    unwrapped(entry.initializer).kind === SyntaxKind.NullKeyword
  );
}
