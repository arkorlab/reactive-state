import {
  type CallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeCallableSource } from './native-out-writes.ts';

/** Native Blob and File stream calls retain a possible original readable result. */

const BLOBS: ReadonlySet<string> = new Set(['Blob', 'File']);

/** A direct stream member of a written native construction, through immutable owner aliases. */
export function nativeBlobStreamSource(call: CallExpression): boolean {
  const member = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    frameMemberName(member) !== 'stream'
  )
    return false;
  const owner = nativeCallableSource(member.expression).source;
  return isNewExpression(owner) && framedNativeConstructor(owner.expression, BLOBS);
}
