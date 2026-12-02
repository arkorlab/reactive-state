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
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { originalNativeReads } from './framed-native-reads.ts';
import { nativeCollectionForHas } from './native-collection-size.ts';

const COLLECTIONS = new Set(['Map', 'Set']);
const REFLECT = new Set(['Reflect']);

/** An unchanged native Map.has or Set.has call returns a Boolean when it completes. */
export function nativeCollectionHasResult(call: CallExpression): boolean {
  const borrowed = borrowedTextCall(call);
  let receiver: Expression;
  let path: string | undefined;
  if (borrowed === undefined) {
    const member = unwrapped(call.expression);
    if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
    if (frameMemberName(member) !== 'has') return false;
    receiver = member.expression;
  } else {
    path = borrowed.path.join('.');
    if (path !== 'Map.prototype.has' && path !== 'Set.prototype.has') return false;
    receiver = borrowed.receiver;
  }
  const quiet = originalNativeReads(receiver, call, borrowed !== undefined);
  const quietRead = (name: Identifier): boolean => quiet.has(name);
  const name = nativeCollectionForHas(receiver, call, quietRead);
  if (name === undefined || (path !== undefined && path !== `${name}.prototype.has`)) return false;
  return unchangedCollectionMethod(call, borrowed !== undefined, quietRead);
}

/** Fixed native forwarding keeps original collection and Reflect.apply identity. */
function unchangedCollectionMethod(
  call: CallExpression,
  borrowed: boolean,
  quietRead: (name: Identifier) => boolean,
): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, COLLECTIONS, quietRead);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, COLLECTIONS, quietRead) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, COLLECTIONS, quietRead)
  );
}
