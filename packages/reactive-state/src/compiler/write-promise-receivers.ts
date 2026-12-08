import {
  type Expression,
  isBinaryExpression,
  isConditionalExpression,
  isIdentifier,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameBindingOf, frameTypeOf } from './framed-bindings.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { constantInitializer, constantOrigin, framedSourceValues } from './framed-sources.ts';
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
  /** A value a `let` or `var` variable may hold, which a `const` alias does not follow. */
  readonly held: boolean;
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
 * What a `let` or `var` receiver may hold where it is read: its initializer where nothing has
 * replaced it, and the values assigned to it. None where the name is no such whole variable, or a
 * value comes from a pattern or has no source to follow, so the name itself is the receiver.
 */
function mutableValues(name: Expression): readonly Expression[] | undefined {
  if (!isIdentifier(name) || constantInitializer(name) !== undefined) return undefined;
  const selected = frameBindingOf(name);
  if (
    selected === undefined ||
    selected.keys.length > 0 ||
    !isVariableDeclaration(selected.binding) ||
    !isIdentifier(selected.binding.name) ||
    !isVariableStatement(selected.binding.parent.parent)
  )
    return undefined;
  const values = framedHeldValues(name, [], name);
  if (values === undefined) return undefined;
  const all = values.initial === undefined ? values.held : [values.initial, ...values.held];
  return all.length === 0 || all.some((each) => each.keys.length > 0)
    ? undefined
    : all.map((each) => each.value);
}

/** The arms of a conditional receiver, or what a `let` or `var` receiver may hold. */
function alternatives(
  at: Expression,
  mutable: boolean,
): { readonly values: readonly Expression[]; readonly held: boolean } | undefined {
  if (isConditionalExpression(at) || isBinaryExpression(at)) {
    const arms = framedSourceValues(at);
    return arms === undefined ? undefined : { values: arms, held: false };
  }
  const values = mutable ? mutableValues(at) : undefined;
  return values === undefined ? undefined : { values, held: true };
}

/**
 * Follow each written receiver alternative with its own evidence about native Promise methods. A
 * receiver supports a method call, so a nullish alternative is left out unless the caller reads
 * values. A `let` or `var` receiver is followed to what it may hold when the caller asks for it,
 * as a `const` alias is followed to its initializer.
 */
export function receiverBranches(
  value: Expression,
  limit: number,
  {
    nullish = false,
    mutable = false,
  }: { readonly nullish?: boolean; readonly mutable?: boolean } = {},
): readonly ReceiverBranch[] | undefined {
  const pending: Pick<ReceiverBranch, 'value' | 'type' | 'held'>[] = [
    { value, type: 'ordinary', held: false },
  ];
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
    const split = alternatives(at, mutable);
    if (split !== undefined) {
      for (const branch of split.values)
        pending.push({ value: branch, type, held: item.held || split.held });
    } else if (nullish || (!isNullishExpression(at) && !isVoidExpression(at)))
      found.push({ value: at, written: item.value, type, held: item.held });
  }
  return found;
}
