import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isIdentifier,
  isNewExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { eventPromiseExecutorInputs, eventThenableInputs } from './event-promise-executors.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedSourceValues } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { borrowedContinuation, continuationForwarded } from './multipart-promise-forward.ts';
import { possiblePromiseThrows } from './multipart-promise-throws.ts';
import { forwardedRejectionArguments } from './multipart-rejection-arguments.ts';
import { withResolversRejections } from './multipart-with-resolvers.ts';
import { regexpAssignments } from './render-regexp-assignments.ts';
import { regexpPromiseReceiver } from './render-regexp-promise-receiver.ts';
import { callableAnswers } from './write-call-returns.ts';
import type { Keys } from './write-declarations.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const REJECTS: ReadonlySet<string> = new Set(['Promise.reject']);
const LIMIT = 2048;

/** Source-written native continuations retain borrowed answers and forwarded original inputs. */
export function regexpContinuationInputs(
  call: CallExpression,
  resolve: (value: Expression) => readonly Expression[] | undefined,
  selected?: Keys,
  awaitSelected = false,
): readonly Expression[] | undefined {
  const found = selected === undefined ? borrowedAnswers(call) : [];
  const forwarded = continuationForwarded(call, selected, {
    unwrap: unwrappedFulfillment,
    ...(awaitSelected && { unwrapSelected: unwrappedFulfillment }),
    receiverProof: regexpPromiseReceiver,
  });
  for (const source of forwarded) {
    if (source.overflow === true) return undefined;
    const values =
      source.rejection === true ? regexpRejectionValues(source.value) : resolve(source.value);
    if (values === undefined) return undefined;
    const keys = source.keys.filter((key): key is string => key !== undefined);
    if (keys.length !== source.keys.length) return undefined;
    found.push(...selectedValues(values, keys, call));
    if (found.length > LIMIT) return undefined;
  }
  return found;
}

/** Borrowed native continuation handlers retain source-written answers. */
function borrowedAnswers(call: CallExpression): Expression[] {
  const borrowed = borrowedContinuation(call);
  if (borrowed === undefined || !regexpPromiseReceiver(borrowed.receiver)) return [];
  return borrowed.handlers.flatMap((handler) =>
    functionSources(handler).functions.flatMap((fn) => callableAnswers(fn, true)),
  );
}

/** Select each forwarded fulfillment without manufacturing expressions. */
function selectedValues(
  values: readonly Expression[],
  keys: readonly string[],
  call: CallExpression,
): Expression[] {
  if (keys.length === 0) return [...values];
  return values.flatMap((value) => {
    const selected = framedSelectedValues(value, keys, call);
    return selected.flatMap((each) => (each.keys.length === 0 ? [each.value] : []));
  });
}

/** Native rejection and source-written throws retain possible original reason expressions. */
export function regexpRejectionValues(input: Expression): readonly Expression[] | undefined {
  const pending = [input];
  const seen = new Set<Expression>();
  const found: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (seen.size > LIMIT) return undefined;
    const sources = rejectedSources(value);
    if (sources === undefined) return undefined;
    found.push(...sources.values);
    pending.push(...sources.pending);
    if (found.length > LIMIT) return undefined;
  }
  return found;
}

/** One rejected source keeps its possible aliases, inputs and written throws. */
function rejectedSources(
  value: Expression,
): { readonly values: readonly Expression[]; readonly pending: readonly Expression[] } | undefined {
  const values = [...withResolversRejections(value), ...eventThenableInputs(value, 1)];
  const pending = [...(framedSourceValues(value) ?? [])];
  if (isIdentifier(value)) {
    const initial = initializerOf(value);
    if (initial !== undefined) pending.push(initial);
    pending.push(
      ...regexpAssignments(value)
        .filter((source) => source.keys.length === 0)
        .map((source) => source.value),
    );
  }
  if (isNewExpression(value)) values.push(...eventPromiseExecutorInputs(value, 1));
  if (isCallExpression(value)) {
    const callValues = rejectedCallValues(value);
    if (callValues === undefined) return undefined;
    values.push(...callValues);
  }
  const thrown = possiblePromiseThrows(value);
  if (thrown === undefined) return undefined;
  values.push(...thrown);
  return { values, pending };
}

/** Native reject and called helpers retain their possible explicit reason. */
function rejectedCallValues(value: CallExpression): readonly Expression[] | undefined {
  const formal = forwardedRejectionArguments(value);
  if (formal === undefined) return undefined;
  const rejected = nativePrefixArguments(value, REJECTS, 1);
  if (rejected === undefined && nativePrefixArguments(value, REJECTS, 0) !== undefined)
    return undefined;
  const reason = rejected?.[0];
  return [...formal, ...(reason === undefined ? [] : [reason])];
}

/** A callback's directly returned native Promise is fulfilled before its result is selected. */
function unwrappedFulfillment(value: Expression): Expression {
  let current = unwrapped(value);
  const seen = new Set<Expression>();
  const resolves: ReadonlySet<string> = new Set(['Promise.resolve']);
  while (isCallExpression(current) && !seen.has(current)) {
    seen.add(current);
    const next = nativePrefixArguments(current, resolves, 1)?.[0];
    if (next === undefined) break;
    current = unwrapped(next);
  }
  return current;
}
