import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';

const REFLECT = new Set(['Reflect', 'Reflect.apply']);
const FORWARDERS = new Set([
  'Function',
  'Function.prototype',
  'Function.prototype.apply',
  'Function.prototype.call',
]);

/** Number and Boolean formatters retain their receiver even with an opaque argument list. */
export function nativeTextMethodReceiver(
  call: CallExpression,
  owner: string,
  methods: ReadonlySet<string>,
): Expression | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed !== undefined) {
    const method = borrowed.path.at(-1);
    return method !== undefined &&
      borrowed.path.slice(0, -1).join('.') === owner &&
      methods.has(method)
      ? borrowed.receiver
      : undefined;
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const method = frameMemberName(callee);
  return method !== undefined && methods.has(method) ? callee.expression : undefined;
}

/** The borrowed target and the forwarding operation must both retain their native identity. */
export function unchangedNativeMethod(call: CallExpression, owners: ReadonlySet<string>): boolean {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, owners, { members: true }) &&
      unchangedNativeBind(callee, call, REFLECT, { members: true })
    );
  }
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const name = frameMemberName(callee);
    if (name === 'call' || name === 'apply')
      return (
        unchangedNativeBind(callee.expression, call, owners, { members: true }) &&
        unchangedNativeBind(callee, call, FORWARDERS, { members: true })
      );
  }
  return unchangedNativeBind(callee, call, owners, { members: true });
}
