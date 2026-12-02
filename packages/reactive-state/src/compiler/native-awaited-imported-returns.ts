import {
  type AwaitExpression,
  type CallExpression,
  type Expression,
  isCallExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { WriteReading } from './cross-write-types.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeImportedReturns } from './native-imported-returns.ts';
import { regexpAwaitedValues } from './render-regexp-await-values.ts';
import { membersOff } from './write-await-selections.ts';

const LIMIT = 2048;
const RESOLVE = new Set(['Promise.resolve']);

/** Imported async return sources are followed only at an original explicit fulfillment. */
function nativeAwaitedImportedReturns(
  awaiting: AwaitExpression,
  reading: WriteReading | undefined,
): readonly Expression[] | undefined {
  if (reading === undefined) return [];
  const selection = membersOff(awaiting.expression, []);
  const source = unwrapped(selection.of);
  if (!isCallExpression(source)) return [];
  if (selection.keys.length > 0 && !selection.awaitedAt.includes(0)) return [];
  const keys = selection.keys.filter((key): key is string => key !== undefined);
  if (keys.length !== selection.keys.length) return undefined;
  const answers = importedAnswers(source, reading);
  if (answers === undefined || answers.length === 0) return answers;
  const settled = awaitedImportedValues(answers, reading);
  if (settled === undefined || keys.length === 0) return settled;
  return awaitedFields(settled, keys, awaiting);
}

/** Project a separately awaited field only after resolving the original wrapper. */
function awaitedFields(
  settled: readonly Expression[],
  keys: readonly string[],
  awaiting: AwaitExpression,
): readonly Expression[] | undefined {
  const fields: Expression[] = [];
  for (const answer of settled) {
    const selected = framedSelectedValues(answer, keys, awaiting);
    if (fields.length + selected.length > LIMIT) return undefined;
    for (const field of selected) {
      if (field.keys.length > 0) return undefined;
      const values = regexpAwaitedValues(field.value);
      if (values === undefined || fields.length + values.length > LIMIT) return undefined;
      fields.push(...values);
    }
  }
  return fields;
}

/** A selected original actual retains its lexical input path before fulfillment. */
function importedAnswers(
  call: CallExpression,
  reading: WriteReading,
): readonly Expression[] | undefined {
  const returned = nativeImportedReturns(call, [], reading, true);
  if (returned === undefined) return undefined;
  const found: Expression[] = [];
  for (const source of returned) {
    const selected = framedSelectedValues(source.value, source.keys, call);
    if (found.length + selected.length > LIMIT) return undefined;
    for (const item of selected) {
      if (item.keys.length > 0) return undefined;
      found.push(item.value);
    }
  }
  return found;
}

/** Native await and imported fulfillment sources share the original await node. */
export function nativeAwaitedGlobalReturns(
  awaiting: AwaitExpression,
  reading: WriteReading | undefined,
): readonly Expression[] | undefined {
  const original = regexpAwaitedValues(awaiting.expression);
  const imported = nativeAwaitedImportedReturns(awaiting, reading);
  return original === undefined || imported === undefined ? undefined : [...original, ...imported];
}

interface AwaitWork {
  readonly pending: Expression[];
  readonly found: Expression[];
  readonly reading: WriteReading;
}

/** Source-known imported return chains share one finite node budget and preserve original nodes. */
function awaitedImportedValues(
  initial: readonly Expression[],
  reading: WriteReading,
): readonly Expression[] | undefined {
  const work: AwaitWork = { pending: [...initial], found: [], reading };
  const seen = new Set<Expression>();
  for (let next = work.pending.pop(); next !== undefined; next = work.pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (seen.size > LIMIT) return undefined;
    const settled = regexpAwaitedValues(value);
    if (settled === undefined || work.found.length + settled.length > LIMIT) return undefined;
    for (const answer of settled) {
      if (!addAwaitedAnswer(answer, value, settled.length > 1, work)) return undefined;
    }
  }
  return work.found;
}

/** A proven imported call expands before its raw Promise can be used as a result. */
function addAwaitedAnswer(
  answer: Expression,
  origin: Expression,
  multiple: boolean,
  work: AwaitWork,
): boolean {
  const imported = isCallExpression(answer) ? importedAnswers(answer, work.reading) : [];
  if (imported === undefined) return false;
  if (imported.length > 0) {
    if (work.pending.length + work.found.length + imported.length > LIMIT) return false;
    work.pending.push(...imported);
    return true;
  }
  if (
    answer === origin &&
    multiple &&
    isCallExpression(answer) &&
    framedNativeConstructor(answer.expression, RESOLVE)
  )
    return true;
  work.found.push(answer);
  return true;
}
