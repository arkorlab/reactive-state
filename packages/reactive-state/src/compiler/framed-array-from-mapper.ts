import { type CallExpression, type Expression, isArrayLiteralExpression } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';

const ARRAY_FROM: ReadonlySet<string> = new Set(['Array.from']);

/** A source-known native factory keeps the original iterable and synchronous mapper positions. */
export function arrayFromMapper(
  call: CallExpression,
): { readonly receiver: Expression; readonly callback: Expression } | undefined {
  if (!framedNativeConstructor(call.expression, ARRAY_FROM)) return undefined;
  const given = framedArgumentPrefix(call, call.arguments, 2);
  if (given.unknown || (given.alternatives?.length ?? 0) > 0) return undefined;
  const receiver = given.values[0];
  const callback = given.values[1];
  return receiver === undefined || callback === undefined ? undefined : { receiver, callback };
}

export function arrayFromMapping(call: CallExpression):
  | {
      readonly receiver: Expression;
      readonly callback: Expression;
      readonly borrowed: boolean;
      readonly expanded: boolean;
      readonly method: string;
      readonly factory: boolean;
    }
  | undefined {
  const factory = arrayFromMapper(call);
  return factory === undefined
    ? undefined
    : { ...factory, borrowed: true, expanded: false, method: 'map', factory: true };
}

export function emptyFromMapperInput(receiver: Expression): boolean {
  const value = unwrapped(receiver);
  return isArrayLiteralExpression(value) && value.elements.length === 0;
}
