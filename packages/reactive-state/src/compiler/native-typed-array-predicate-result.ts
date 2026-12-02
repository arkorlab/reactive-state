import {
  type CallExpression,
  type Expression,
  type Identifier,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { originalNativeReads } from './framed-native-reads.ts';
import { TYPED_ARRAY_CONSTRUCTORS } from './native-constructor-ancestors.ts';
import { nativeTypedArray } from './native-typed-array-length.ts';

const METHODS = new Set(['every', 'includes', 'some']);
const INDEX_METHODS = new Set(['findIndex', 'findLastIndex', 'indexOf', 'lastIndexOf']);
const REFLECT = new Set(['Reflect']);

/** Source-known native typed-array predicates return Boolean whenever the call completes. */
export function nativeTypedArrayPredicateResult(call: CallExpression): boolean {
  return nativeTypedArrayMethodResult(call, METHODS);
}

/** Source-known native typed-array index searches return Number whenever the call completes. */
export function nativeTypedArrayIndexResult(call: CallExpression): boolean {
  return nativeTypedArrayMethodResult(call, INDEX_METHODS);
}

/** Each finite method set retains its original native callable and receiver proof. */
export function nativeTypedArrayMethodResult(
  call: CallExpression,
  methods: ReadonlySet<string>,
): boolean {
  const borrowed = borrowedTextCall(call);
  let receiver: Expression;
  if (borrowed === undefined) {
    const callee = unwrapped(call.expression);
    if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
    const name = frameMemberName(callee);
    if (name === undefined || !methods.has(name)) return false;
    receiver = callee.expression;
    if (sourceArrayFunction(callee)) return false;
  } else {
    const [owner, prototype, name, ...rest] = borrowed.path;
    if (
      owner === undefined ||
      prototype !== 'prototype' ||
      name === undefined ||
      rest.length > 0 ||
      !TYPED_ARRAY_CONSTRUCTORS.has(owner) ||
      !methods.has(name)
    )
      return false;
    if (
      borrowed.applied !== undefined &&
      framedAppliedArguments(call, borrowed.applied) === undefined
    )
      return false;
    receiver = borrowed.receiver;
  }
  const reads = originalNativeReads(receiver, call, borrowed !== undefined);
  const quietRead = (name: Identifier): boolean => reads.has(name);
  return (
    nativeTypedArray(receiver, call, quietRead) &&
    unchangedTypedMethod(call, borrowed !== undefined, quietRead)
  );
}

/** Original native method identity and the separate Reflect owner remain unchanged. */
function unchangedTypedMethod(
  call: CallExpression,
  borrowed: boolean,
  quietRead: (name: Identifier) => boolean,
): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, TYPED_ARRAY_CONSTRUCTORS, quietRead);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, TYPED_ARRAY_CONSTRUCTORS, quietRead) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, TYPED_ARRAY_CONSTRUCTORS, quietRead)
  );
}
