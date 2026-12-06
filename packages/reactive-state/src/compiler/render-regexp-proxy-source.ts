import { type Expression, isNewExpression } from 'typescript/ast';

import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';

const PROXY_CONSTRUCTORS: ReadonlySet<string> = new Set(['Proxy']);

/** A native Proxy retains its source target; an unresolved first spread remains conservative. */
export function regexpProxySource(value: Expression): readonly Expression[] | null | undefined {
  if (!isNewExpression(value) || !framedNativeConstructor(value.expression, PROXY_CONSTRUCTORS))
    return undefined;
  const prefix = framedArgumentPrefix(value, value.arguments ?? [], 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return null;
  return prefix.values[0] === undefined ? [] : [prefix.values[0]];
}
