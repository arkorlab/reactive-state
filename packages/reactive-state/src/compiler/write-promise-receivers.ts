import {
  type Expression,
  isBinaryExpression,
  isConditionalExpression,
  isVoidExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameTypeOf } from './framed-bindings.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import { isNullishExpression } from './framed-template-argument-receivers.ts';
import { onlyNamedReceiverTypes } from './local-type-member-arguments.ts';
import { namesLocalMemberType } from './local-type-reading.ts';

const PROMISE_TYPES = new Set(['Promise', 'PromiseLike']);
type ReceiverType = 'ordinary' | 'mixed' | 'native';
export interface ReceiverBranch {
  readonly value: Expression;
  /** The branch as written: `value` is what a whole `const` alias holds, which leaves out its writes. */
  readonly written: Expression;
  readonly type: ReceiverType;
}

/** A written mixed union admits a native receiver even where the loader's source is unavailable. */
function receiverType({ value, type }: Pick<ReceiverBranch, 'value' | 'type'>): ReceiverType {
  if (type === 'native') return type;
  const evidence = frameTypeOf(value);
  if (evidence === undefined) return type;
  if (onlyNamedReceiverTypes(evidence.type, evidence.keys, PROMISE_TYPES)) return 'native';
  return namesLocalMemberType(evidence.type, evidence.keys, PROMISE_TYPES) ? 'mixed' : type;
}

/**
 * Follow each written receiver alternative with its own evidence about native Promise methods. A
 * receiver supports a method call, so a nullish alternative is left out unless the caller reads values.
 */
export function receiverBranches(
  value: Expression,
  limit: number,
  nullish = false,
): readonly ReceiverBranch[] | undefined {
  const pending: Pick<ReceiverBranch, 'value' | 'type'>[] = [{ value, type: 'ordinary' }];
  const visited = {
    ordinary: new Set<Expression>(),
    mixed: new Set<Expression>(),
    native: new Set<Expression>(),
  };
  const found: ReceiverBranch[] = [];
  let count = 0;
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const type = receiverType(item);
    const at = constantOrigin(item.value) ?? unwrapped(item.value);
    if (visited[type].has(at)) continue;
    if (count >= limit) return undefined;
    count += 1;
    visited[type].add(at);
    const branches =
      isConditionalExpression(at) || isBinaryExpression(at) ? framedSourceValues(at) : undefined;
    if (branches !== undefined) {
      for (const branch of branches) pending.push({ value: branch, type });
    } else if (nullish || (!isNullishExpression(at) && !isVoidExpression(at)))
      found.push({ value: at, written: item.value, type });
  }
  return found;
}
