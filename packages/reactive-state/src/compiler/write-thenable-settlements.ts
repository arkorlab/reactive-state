import {
  type Expression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isNewExpression,
  isPropertyAccessExpression,
  isVariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { eventPromiseExecutorInputs, eventThenableInputs } from './event-promise-executors.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);

/** Source-known native resolve keeps the rejection inputs of an adopted written thenable. */
export function thenableSettlementInputs(receiver: Expression): {
  readonly fulfilled: readonly Expression[];
  readonly rejected: readonly Expression[];
} {
  const promises: Expression[] = [receiver];
  const thenables: Expression[] = [];
  const fulfilled: Expression[] = [];
  const rejected: Expression[] = [];
  const seen = new Set<Expression>();
  for (let next = promises.pop(); next !== undefined; next = promises.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (isCallExpression(value)) {
      const input = nativePrefixArguments(value, RESOLVES, 1)?.[0];
      if (input !== undefined) thenables.push(input);
    }
    if (isNewExpression(value)) {
      fulfilled.push(...eventPromiseExecutorInputs(value));
      rejected.push(...eventPromiseExecutorInputs(value, 1));
    }
    promises.push(...writtenSources(value));
  }
  seen.clear();
  for (let next = thenables.pop(); next !== undefined; next = thenables.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (isObjectLiteralExpression(value) || isNewExpression(value)) {
      const answers = eventThenableInputs(value);
      const reasons = eventThenableInputs(value, 1);
      fulfilled.push(...answers);
      rejected.push(...reasons);
      thenables.push(...answers, ...reasons);
    }
    thenables.push(...writtenSources(value));
  }
  return { fulfilled, rejected };
}

/** Whole lexical aliases and written branches retain their source expressions. */
export function writtenSources(value: Expression): readonly Expression[] {
  if (isIdentifier(value)) {
    const binding = frameBindingOf(value);
    const initial =
      binding !== undefined && isVariableDeclaration(binding.binding)
        ? binding.binding.initializer
        : undefined;
    const origins =
      initial === undefined
        ? []
        : receiverSources(initial, binding?.keys ?? []).filter(isExpression);
    return [
      ...origins,
      ...framedAssignedSources(value).flatMap((source) =>
        receiverSources(source.value, source.keys).filter(isExpression),
      ),
    ];
  }
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const selected = membersOff(value, []);
    return receiverSources(selected.of, selected.keys).filter(isExpression);
  }
  return isConditionalExpression(value) ? [value.whenTrue, value.whenFalse] : [];
}
