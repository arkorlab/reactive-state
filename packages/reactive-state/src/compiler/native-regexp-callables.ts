import { type Expression, isElementAccessExpression } from 'typescript/ast';

import { nativeCallableSource } from './native-out-writes.ts';
import { nativePatternSymbol } from './pattern-writes.ts';

/** Only a fixed well-known Symbol on the native RegExp prototype supplies this callable path. */
export function nativeRegExpSymbolPath(expression: Expression): readonly string[] | undefined {
  const source = nativeCallableSource(expression).source;
  if (!isElementAccessExpression(source)) return undefined;
  if (nativeCallableSource(source.expression).path?.join('.') !== 'RegExp.prototype')
    return undefined;
  const key = nativeCallableSource(source.argumentExpression);
  const method = nativePatternSymbol(key.source);
  return method !== undefined && key.path?.join('.') === method
    ? ['RegExp', 'prototype', method]
    : undefined;
}
