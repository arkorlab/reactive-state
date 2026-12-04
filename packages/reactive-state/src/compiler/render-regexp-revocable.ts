import type { CallExpression } from 'typescript/ast';

import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';

const REVOCABLE = new Set(['Proxy.revocable']);

/** A revocable record's proxy field retains the native proxy target's original identity. */
export function regexpRevocableSelections(
  call: CallExpression,
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  if (keys.length === 0 || (keys[0] !== 'proxy' && keys[0] !== undefined)) return [];
  const native = framedNativeArguments(call, REVOCABLE);
  if (native === undefined || native.constructed) return [];
  if (native.args === undefined) return undefined;
  const prefix = framedArgumentPrefix(call, native.args, 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const target = prefix.values[0];
  return target === undefined ? [] : [{ value: target, keys: keys.slice(1) }];
}
