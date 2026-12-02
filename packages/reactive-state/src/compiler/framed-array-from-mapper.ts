import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isNewExpression,
  isOmittedExpression,
  isSpreadElement,
  isVoidExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { constantValue } from './numbers.ts';

const ARRAY: ReadonlySet<string> = new Set(['Array']);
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
  if (receiver === undefined || callback === undefined) return undefined;
  const selected = unwrapped(callback);
  if (
    isOmittedExpression(selected) ||
    isVoidExpression(selected) ||
    globalPathOf(selected)?.join('.') === 'undefined'
  )
    return undefined;
  return { receiver, callback };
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
    : {
        ...factory,
        borrowed: true,
        expanded: call.arguments.some((argument) => isSpreadElement(argument)),
        method: 'map',
        factory: true,
      };
}

export function emptyFromMapperInput(receiver: Expression): boolean {
  const value = unwrapped(receiver);
  if (isArrayLiteralExpression(value)) return value.elements.length === 0;
  if (
    (!isCallExpression(value) && !isNewExpression(value)) ||
    !framedNativeConstructor(value.expression, ARRAY)
  ) {
    return false;
  }
  const given = value.arguments ?? [];
  const first = given[0];
  return first === undefined || (given.length === 1 && constantValue(first) === 0);
}
