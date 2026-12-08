import {
  type CallExpression,
  type Expression,
  isAwaitExpression,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { eventPromiseExecutorInputs } from './event-promise-executors.ts';
import { thenableThisSources } from './event-thenable-this.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { possibleAwaitedValue, possiblePromiseValue } from './multipart-awaited.ts';
import { possiblePromiseThrows } from './multipart-promise-throws.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const ALL: ReadonlySet<string> = new Set(['Promise.all']);
const ALL_SETTLED: ReadonlySet<string> = new Set(['Promise.allSettled']);
const REJECT: ReadonlySet<string> = new Set(['Promise.reject']);

/** A selected member of an awaited container can still hold written FormData. */
export function possibleAwaitedMemberFormData(
  node: Expression,
  possible: (value: Expression) => boolean,
): boolean {
  let value = unwrapped(node);
  const keys: (string | undefined)[] = [];
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    keys.unshift(frameMemberName(value));
    value = unwrapped(value.expression);
  }
  return (
    keys.length > 0 &&
    possibleMemberPath(value, keys, { point: node, possible, awaited: false }, new Set())
  );
}

interface MemberContext {
  readonly point: Expression;
  readonly possible: (value: Expression) => boolean;
  readonly awaited: boolean;
}

/** Preserve selection paths across awaits and conservatively enumerate unknown keys. */
function possibleMemberPath(
  value: Expression,
  keys: readonly (string | undefined)[],
  context: MemberContext,
  seen: Set<Expression>,
): boolean {
  const source = unwrapped(value);
  if (seen.has(source)) return false;
  const following = new Set([...seen, source]);
  if (keys.length === 0)
    return (
      context.possible(source) ||
      thenableThisSources(source).some((input) => context.possible(input))
    );
  if (isAwaitExpression(source)) {
    return (
      possibleAwaitedValue(source, (answer) =>
        possibleMemberPath(answer, keys, { ...context, awaited: true }, new Set(following)),
      ) || possiblePromiseValue(source.expression, context.possible, possiblePromiseThrows, keys)
    );
  }
  const [key, ...rest] = keys;
  if (context.awaited && isCallExpression(source)) {
    const batch = possibleBatchMember(source, keys, context, following);
    if (batch !== undefined) return batch;
  }
  const choices =
    key === undefined
      ? framedSelectedMembers(source, [], context.point)
      : framedSelectedValues(source, [key], context.point);
  return choices.some((choice) => {
    const remaining = choice.keys.length === 0 ? rest : keys;
    return possibleMemberPath(choice.value, remaining, context, new Set(following));
  });
}

/** Batch results select one input, with allSettled adding a result field. */
function possibleBatchMember(
  source: CallExpression,
  keys: readonly (string | undefined)[],
  context: MemberContext,
  following: Set<Expression>,
): boolean | undefined {
  const settled = nativePrefixArguments(source, ALL_SETTLED, 1)?.[0];
  const input = nativePrefixArguments(source, ALL, 1)?.[0] ?? settled;
  if (input === undefined) return undefined;
  const [key, ...rest] = keys;
  const field = settled === undefined ? undefined : rest[0];
  if (settled !== undefined && field !== undefined && field !== 'value' && field !== 'reason')
    return false;
  if (settled !== undefined && rest.length === 0) return false;
  const remaining = settled === undefined ? rest : rest.slice(1);
  const choices =
    key === undefined
      ? framedSelectedMembers(input, [], context.point)
      : framedSelectedValues(input, [key], context.point);
  return choices.some((choice) => {
    if (choice.keys.length > 0) return false;
    return possiblePromiseValue(choice.value, (answer) => {
      const candidate = unwrapped(answer);
      const rejection = isCallExpression(candidate)
        ? nativePrefixArguments(candidate, REJECT, 1)?.[0]
        : undefined;
      if (possibleMemberPath(candidate, remaining, context, new Set(following))) return true;
      const reasons = isNewExpression(candidate)
        ? [...eventPromiseExecutorInputs(candidate, 1)]
        : [];
      if (rejection !== undefined) reasons.push(rejection);
      const thrown = possiblePromiseThrows(candidate);
      if (thrown === undefined) return true;
      reasons.push(...thrown);
      return reasons.some((reason) => {
        return possiblePromiseValue(reason, (value) =>
          possibleMemberPath(value, remaining, context, new Set(following)),
        );
      });
    });
  });
}

/** Fully selected source-written members keep their original read point and literal overwrite proof. */
export function memberValues(node: Expression): readonly Expression[] {
  let value = unwrapped(node);
  const keys: string[] = [];
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = frameMemberName(value);
    if (key === undefined) return [];
    keys.unshift(key);
    value = unwrapped(value.expression);
  }
  if (keys.length === 0) return [];
  const values: Expression[] = [];
  for (const selected of framedSelectedValues(value, keys, node)) {
    if (selected.keys.length === 0) values.push(selected.value);
  }
  return values;
}
