import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { sourceArrayFunction, sourceArrayMethod } from './framed-array-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';

const JOIN_PATH = 'Array.prototype.join';
const STRING_PATH = 'Array.prototype.toString';
const ARRAY = new Set(['Array', JOIN_PATH]);
const ARRAY_STRING = new Set(['Array', JOIN_PATH, STRING_PATH]);
const REFLECT = new Set(['Reflect']);

/** A source-known native array text method returns a String whenever it completes. */
export function nativeArrayJoinResult(call: CallExpression): boolean {
  const selected = selectedArrayText(call);
  if (selected === undefined) return false;
  const { receiver, name, borrowed } = selected;
  if (name === 'toString' && sourceArrayMethod(receiver, ['join'])) return false;
  const owners = name === 'toString' ? ARRAY_STRING : ARRAY;
  const source = framedQuietSource(receiver, undefined, call.end);
  return (
    source !== undefined &&
    isArrayLiteralExpression(source) &&
    framedQuietInputs([source], owners) &&
    unchangedJoinMethod(call, borrowed, owners)
  );
}

/** Retain the original receiver and distinguish join from its native toString caller. */
function selectedArrayText(
  call: CallExpression,
):
  | { readonly receiver: Expression; readonly name: string; readonly borrowed: boolean }
  | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed !== undefined) {
    const path = borrowed.path.join('.');
    if (path !== JOIN_PATH && path !== STRING_PATH) return undefined;
    return {
      receiver: borrowed.receiver,
      name: path === JOIN_PATH ? 'join' : 'toString',
      borrowed: true,
    };
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const name = frameMemberName(callee);
  if (name !== 'join' && name !== 'toString') return undefined;
  if (sourceArrayFunction(callee)) return undefined;
  return { receiver: callee.expression, name, borrowed: false };
}

/** Native forwarding retains the original Array method and Reflect.apply separately. */
function unchangedJoinMethod(
  call: CallExpression,
  borrowed: boolean,
  owners: ReadonlySet<string>,
): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, owners);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, owners) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, owners)
  );
}
