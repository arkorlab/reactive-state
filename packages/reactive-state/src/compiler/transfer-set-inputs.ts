import { type Expression, isNewExpression } from 'typescript/ast';

import { framedNativeConstructor } from './framed-sources.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';

const SETS: ReadonlySet<string> = new Set(['Set']);

/** A native Set spread may retain each original input value beside its existing holder candidate. */
export function transferSetInputs(expression: Expression): readonly Expression[] {
  const source = nativeCallableSource(expression).source;
  return isNewExpression(source) && framedNativeConstructor(source.expression, SETS)
    ? nativeArgumentAt(source, source.arguments ?? [], 0)
    : [];
}
