import {
  type CallExpression,
  type Expression,
  type NewExpression,
  isArrayLiteralExpression,
  isArrowFunction,
  isElementAccessExpression,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isPropertyAccessExpression,
  isRegularExpressionLiteral,
  isStringLiteral,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedValues } from './framed-writes.ts';
import {
  inheritedErrorConstructor,
  inheritedTypedArrayConstructor,
  TYPED_ARRAY_CONSTRUCTOR,
  TYPED_ARRAY_CONSTRUCTORS,
  TYPED_ARRAY_PROTOTYPE,
} from './native-constructor-ancestors.ts';
import { literalNativeHolders } from './native-literal-prototype.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import {
  nativeInstanceConstructor,
  nativeObjectPrototypeNamespace,
} from './native-platform-inheritance.ts';
import { nativePrototypeObjectParent } from './native-prototype-object-parent.ts';
import { nativeSourceFunctionPrototype } from './native-source-function-prototype.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const GET_PROTOTYPE: ReadonlySet<string> = new Set([
  'Object.getPrototypeOf',
  'Reflect.getPrototypeOf',
]);
/** These native functions have Function.prototype as their immediate prototype. */
const FUNCTION_PROTOTYPE_TARGETS: ReadonlySet<string> = new Set([
  'Array',
  'ArrayBuffer',
  'BigInt',
  'Boolean',
  'DataView',
  'Date',
  'Error',
  'Function',
  'Map',
  'Number',
  'Object',
  'Promise',
  'Proxy',
  'RegExp',
  'Set',
  'SharedArrayBuffer',
  'String',
  'Symbol',
  'WeakMap',
  'WeakSet',
]);

const GLOBALS = new Set(['Object', 'Reflect']);
const ERROR_CONSTRUCTOR = new Set(['Error']);
const ERROR_CONSTRUCTOR_PATH = 3;
const OBJECT_GET = new Set(['Object.getPrototypeOf']);
const REFLECT_GET = new Set(['Reflect.getPrototypeOf']);

/** A source-known fresh plain object's immediate prototype is Object.prototype. */
export function nativeObjectPrototypeGet(call: CallExpression): boolean {
  const target = nativePrefixArguments(call, GET_PROTOTYPE, 1)?.[0];
  if (target === undefined || !unchangedNativeBind(call.expression, call, GLOBALS)) return false;
  return (
    freshPlainObject(target, call) ||
    nativeNamespacePrototype(target, call) ||
    nativePrototypeObjectParent(unexposedValue(target, call), target, call)
  );
}

/** A known native namespace keeps its immediate prototype only while unexposed. */
function nativeNamespacePrototype(target: Expression, call: CallExpression): boolean {
  const path = nativeCallableSource(target).path;
  const name = path?.length === 1 ? path[0] : undefined;
  if (name === undefined || !nativeObjectPrototypeNamespace(name)) return false;
  const namespaces = new Set([name]);
  const quietNatives = new Set([name, 'Object', 'Reflect', ...GET_PROTOTYPE]);
  return (
    framedNativeConstructor(target, namespaces) &&
    unchangedNativeBind(target, call, namespaces) &&
    framedQuietInputs(call.arguments, quietNatives)
  );
}

/** Original literal prototype holders retain source-known unexposed arguments. */
function nativeLiteralPrototypeGet(call: CallExpression): readonly string[] {
  const object = nativePrefixArguments(call, OBJECT_GET, 1)?.[0];
  const target = object ?? nativePrefixArguments(call, REFLECT_GET, 1)?.[0];
  if (target === undefined || !unchangedNativeBind(call.expression, call, GLOBALS)) return [];
  const value = unexposedValue(target, call);
  if (value === undefined) return [];
  if (nativeErrorPrototypeParent(target, call)) return ['Error.prototype'];
  if (nativeTypedArrayPrototypeParent(target, call)) return [TYPED_ARRAY_PROTOTYPE];
  if (isNewExpression(value)) {
    const holder = nativeConstructedPrototype(value);
    return holder === undefined ? [] : [holder];
  }
  if (
    object === undefined &&
    !isArrayLiteralExpression(value) &&
    !isRegularExpressionLiteral(value) &&
    !isArrowFunction(value) &&
    !isFunctionExpression(value)
  )
    return [];
  return literalNativeHolders(value);
}

/** A selected constructor member is distinct from an unchanged shared prototype. */
export function nativeSelectedPrototypeGet(
  call: CallExpression,
  keys: readonly string[],
): readonly string[] {
  return nativeLiteralPrototypeGet(call).filter((holder) => {
    if (holder !== TYPED_ARRAY_PROTOTYPE || keys[0] !== 'constructor') return true;
    if (keys[1] === 'prototype') return true;
    return !nativeTypedArrayPrototypeConstructorUnchanged(call);
  });
}

/** A typed-array prototype directly inherits the shared typed-array prototype. */
function nativeTypedArrayPrototypeParent(target: Expression, call: CallExpression): boolean {
  const path = nativeCallableSource(target).path;
  if (path?.length !== 2 || path[1] !== 'prototype') return false;
  const name = path[0];
  if (name === undefined || !inheritedTypedArrayConstructor(name)) return false;
  const prototype = new Set([`${name}.prototype`]);
  const quietNatives = new Set([`${name}.prototype`, name, 'Object', 'Reflect', ...GET_PROTOTYPE]);
  const value = unwrapped(target);
  const member =
    isPropertyAccessExpression(value) || isElementAccessExpression(value) ? value : undefined;
  const owner = member === undefined ? target : member.expression;
  const identity =
    framedNativeConstructor(target, prototype) ||
    (member !== undefined &&
      frameMemberName(member) === 'prototype' &&
      framedNativeConstructor(owner, new Set([name])));
  return (
    identity &&
    unchangedNativeBind(owner, call, TYPED_ARRAY_CONSTRUCTORS) &&
    call.arguments.every(
      (argument) => argument === target || framedQuietInputs([argument], quietNatives),
    )
  );
}

/** The shared typed-array prototype's constructor remains native while unexposed. */
function nativeTypedArrayPrototypeConstructorUnchanged(call: CallExpression): boolean {
  return unchangedNativeBind(call, call, TYPED_ARRAY_CONSTRUCTORS);
}

/** A native Error subclass prototype directly inherits the original Error prototype. */
function nativeErrorPrototypeParent(target: Expression, call: CallExpression): boolean {
  const path = nativeCallableSource(target).path;
  if (path?.length !== 2 || path[1] !== 'prototype') return false;
  const name = path[0];
  if (name === undefined || !inheritedErrorConstructor(name)) return false;
  const constructor = new Set([name]);
  const prototype = new Set([`${name}.prototype`]);
  const quietNatives = new Set([`${name}.prototype`, name, 'Object', 'Reflect', ...GET_PROTOTYPE]);
  return (
    framedNativeConstructor(target, prototype) &&
    unchangedNativeBind(target, call, constructor) &&
    framedQuietInputs(call.arguments, quietNatives)
  );
}

/** The original instance of a source-known native constructor keeps its immediate prototype. */
function nativeConstructedPrototype(value: NewExpression): string | undefined {
  const path = nativeCallableSource(value.expression).path;
  const name = path?.length === 1 ? path[0] : undefined;
  if (
    name === undefined ||
    name === 'Object' ||
    name === 'Proxy' ||
    !nativeInstanceConstructor(name)
  )
    return undefined;
  const constructors = new Set([name]);
  return framedNativeConstructor(value.expression, constructors) &&
    unchangedNativeBind(value.expression, value, constructors)
    ? name
    : undefined;
}

/** Native __proto__ on an unexposed fresh literal retains the literal's immediate prototype. */
export function recordLiteralPrototypeAccessor(
  expression: Expression,
  keys: readonly string[],
  writes: Set<string> | undefined,
): void {
  if (writes === undefined || keys.length > 0) return;
  for (const holder of nativeLiteralPrototypeAccessor(expression)) writes.add(holder);
}

function nativeLiteralPrototypeAccessor(expression: Expression): readonly string[] {
  const member = unwrapped(expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return [];
  if (frameMemberName(member) !== '__proto__') return [];
  const value = unexposedValue(member.expression, member);
  if (value === undefined || !unchangedNativeBind(member.expression, member, new Set(['Object'])))
    return [];
  if (isObjectLiteralExpression(value))
    return value.properties.length === 0 ? ['Object.prototype'] : [];
  return literalNativeHolders(value);
}

/** Whole unexposed const aliases preserve their original fresh-object creation. */
function unexposedValue(target: Expression, call: Expression): Expression | undefined {
  let value = unwrapped(target);
  const aliases = new Set<FrameBinding>();
  while (isIdentifier(value)) {
    const selected = frameBindingOf(value);
    const binding = selected?.binding;
    if (
      selected === undefined ||
      binding === undefined ||
      selected.keys.length > 0 ||
      aliases.has(binding) ||
      framedAssignedValues(value).length > 0 ||
      !isVariableDeclaration(binding) ||
      !isVariableDeclarationList(binding.parent) ||
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
      binding.initializer === undefined
    )
      return undefined;
    aliases.add(binding);
    value = unwrapped(binding.initializer);
  }
  return argumentArrayExposed(target, aliases, undefined, { through: call.end })
    ? undefined
    : value;
}

function freshPlainObject(target: Expression, call: CallExpression): boolean {
  const value = unexposedValue(target, call);
  if (value === undefined || !isObjectLiteralExpression(value)) return false;
  return !value.properties.some((property) => {
    if (!isPropertyAssignment(property)) return false;
    const name = property.name;
    return (isIdentifier(name) || isStringLiteral(name)) && name.text === '__proto__';
  });
}

/** A standard native Error subclass constructor has Error as its immediate prototype. */
function nativeErrorConstructorPrototypeGet(call: CallExpression): boolean {
  const target = nativePrefixArguments(call, GET_PROTOTYPE, 1)?.[0];
  if (target === undefined || !unchangedNativeBind(call.expression, call, GLOBALS)) return false;
  const path = nativeCallableSource(target).path;
  const name = path?.length === 1 ? path[0] : undefined;
  if (name === undefined || !inheritedErrorConstructor(name)) return false;
  const constructors = new Set([name]);
  const quietNatives = new Set([name, 'Object', 'Reflect', ...GET_PROTOTYPE]);
  return (
    framedNativeConstructor(target, constructors) &&
    unchangedNativeBind(target, call, constructors) &&
    framedQuietInputs(call.arguments, quietNatives)
  );
}

/** Standard typed-array constructors share one unnamed immediate constructor parent. */
function nativeTypedArrayConstructorPrototypeGet(call: CallExpression): boolean {
  const target = nativePrefixArguments(call, GET_PROTOTYPE, 1)?.[0];
  if (target === undefined || !unchangedNativeBind(call.expression, call, GLOBALS)) return false;
  const path = nativeCallableSource(target).path;
  const name = path?.length === 1 ? path[0] : undefined;
  if (name === undefined || !inheritedTypedArrayConstructor(name)) return false;
  const constructors = new Set([name]);
  const quietNatives = new Set([name, 'Object', 'Reflect', ...GET_PROTOTYPE]);
  return (
    framedNativeConstructor(target, constructors) &&
    unchangedNativeBind(target, call, constructors) &&
    framedQuietInputs(call.arguments, quietNatives)
  );
}

/** Native getPrototypeOf on an original constructor yields the Function holder, not its target. */
function nativeFunctionPrototypeGet(value: CallExpression): boolean {
  const target = nativePrefixArguments(value, GET_PROTOTYPE, 1)?.[0];
  return (
    target !== undefined &&
    (framedNativeConstructor(target, FUNCTION_PROTOTYPE_TARGETS) ||
      (unchangedNativeBind(value.expression, value, GLOBALS) &&
        nativeSourceFunctionPrototype(target, value) &&
        value.arguments.every(
          (argument) => argument === target || framedQuietInputs([argument], GLOBALS),
        )))
  );
}

/** The immediate prototype of a known constructor is another original native holder. */
export function nativeConstructorPrototypeHolder(call: CallExpression): string | undefined {
  if (nativeErrorConstructorPrototypeGet(call)) return 'Error';
  if (nativeTypedArrayConstructorPrototypeGet(call)) return TYPED_ARRAY_CONSTRUCTOR;
  return nativeFunctionPrototypeGet(call) ? 'Function' : undefined;
}

/** Error's prototype stays distinct from its unchanged constructor's own static members. */
export function nativeErrorPrototypeSelected(value: Expression, keys: readonly string[]): boolean {
  const path = nativeCallableSource(value).path;
  if (path === undefined) return false;
  const selected = [...path, ...keys];
  if (selected[0] !== 'Error' || selected[1] !== 'prototype') return false;
  if (
    selected.length === ERROR_CONSTRUCTOR_PATH &&
    selected[2] === 'constructor' &&
    unchangedNativeBind(value, value, ERROR_CONSTRUCTOR)
  )
    return false;
  return true;
}
