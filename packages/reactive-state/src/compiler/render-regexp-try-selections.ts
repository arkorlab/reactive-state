import { type CallExpression, type Expression, type Node } from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { functionSources } from './cross-functions.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { tryProjectionOverflow } from './multipart-promise-candidates.ts';
import { trySpreadCallbacks, trySpreadFrames } from './promise-try-spread-callbacks.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';
import { callableAnswers } from './write-call-returns.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { returnedArguments } from './write-return-arguments.ts';

const TRY: ReadonlySet<string> = new Set(['Promise.try']);
const LIMIT = 2048;
type Resolver = (value: Expression) => readonly Expression[] | undefined;
interface Projection {
  readonly call: CallExpression;
  readonly keys: readonly string[];
  readonly resolve: Resolver;
  readonly awaitSelected: boolean;
  readonly budget: { visits: number };
}
interface Work {
  readonly fn: Node;
  readonly answer: Expression;
  readonly given: readonly Expression[];
}

/** Selected callback answers retain their caller's original argument and residual path. */
export function regexpTrySelections(
  call: CallExpression,
  keys: RegexpSelection['keys'],
  resolve: Resolver,
  awaitSelected = false,
): readonly RegexpSelection[] | undefined {
  if (tryProjectionOverflow(call)) return undefined;
  const callback = nativePrefixArguments(call, TRY, 1)?.[0];
  const callbacks = callback === undefined ? trySpreadCallbacks(call) : [callback];
  if (callbacks.length === 0) return [];
  const known = keys.filter((key): key is string => key !== undefined);
  if (known.length !== keys.length) return undefined;
  const work = projectionWork(call, callbacks);
  if (work.length > LIMIT) return undefined;
  const found: RegexpSelection[] = [];
  const query = { call, keys: known, resolve, awaitSelected, budget: { visits: 0 } };
  for (const item of work) {
    const selected = projectedAnswers(item, query);
    if (selected === undefined) return undefined;
    found.push(...selected);
    if (found.length > LIMIT) return undefined;
  }
  return found;
}

/** Existing native try frames bind the callback's actuals without synthetic nodes. */
function projectionWork(call: CallExpression, callbacks: readonly Expression[]): readonly Work[] {
  const inputs = nativePrefixArguments(call, TRY, Infinity);
  const frames =
    inputs === undefined ? trySpreadFrames(call).map((frame) => frame.slice(1)) : [inputs.slice(1)];
  const alternatives = inputs === undefined ? trySpreadCallbacks(call) : [];
  return callbacks
    .flatMap((candidate) => functionSources(candidate).functions)
    .flatMap((fn) => {
      const possible = isAnswering(fn)
        ? alternatives.map((value) => Array.from({ length: fn.parameters.length }, () => value))
        : [];
      const candidates = [...frames, ...possible];
      return callableAnswers(fn, true).flatMap((answer) =>
        candidates.map((given) => ({ fn, answer, given })),
      );
    });
}

/** Fulfill the callback answer before selecting a result field. */
function projectedAnswers(work: Work, query: Projection): readonly RegexpSelection[] | undefined {
  const answers = query.resolve(work.answer);
  if (answers === undefined) return undefined;
  const found: RegexpSelection[] = [];
  for (const outer of answers) {
    query.budget.visits += 1;
    if (query.budget.visits > LIMIT) return undefined;
    const selected = projectOne(work, outer, query);
    if (selected === undefined) return undefined;
    found.push(...selected);
    if (found.length > LIMIT) return undefined;
  }
  return found;
}

/** A separately awaited field is fulfilled only after its original member selection. */
function projectOne(
  work: Work,
  outer: Expression,
  query: Projection,
): readonly RegexpSelection[] | undefined {
  if (!query.awaitSelected) return argumentSelections(work, outer, query.keys, query.call);
  const found: RegexpSelection[] = [];
  for (const selected of framedSelectedValues(outer, query.keys, query.call)) {
    query.budget.visits += 1;
    if (query.budget.visits > LIMIT) return undefined;
    if (selected.keys.length > 0) continue;
    const answers = query.resolve(selected.value);
    if (answers === undefined) return undefined;
    for (const answer of answers) {
      const mapped = argumentSelections(work, answer, [], query.call);
      const fulfilled = fulfillArguments(mapped, query);
      if (fulfilled === undefined) return undefined;
      found.push(...fulfilled);
    }
    if (found.length > LIMIT) return undefined;
  }
  return found;
}

/** Map a selected answer to the caller while retaining the unconsumed selected path. */
function argumentSelections(
  work: Work,
  answer: Expression,
  keys: readonly string[],
  call: CallExpression,
): readonly RegexpSelection[] {
  return returnedArguments(
    work.fn,
    answer,
    { call, borrowed: false, given: work.given },
    { path: keys },
  ).map((item) => ({ value: item.value, keys: [...item.path, ...keys.slice(item.consumed ?? 0)] }));
}

/** Fulfill only the selected actual field after preserving the formal's member path. */
function fulfillArguments(
  selections: readonly RegexpSelection[],
  query: Projection,
): readonly RegexpSelection[] | undefined {
  const found: RegexpSelection[] = [];
  for (const selection of selections) {
    const values = fulfillArgument(selection, query);
    if (values === undefined) return undefined;
    found.push(...values);
    if (found.length > LIMIT) return undefined;
  }
  return found;
}

/** Resolve the selected original actual only after consuming its remaining member path. */
function fulfillArgument(
  selection: RegexpSelection,
  query: Projection,
): readonly RegexpSelection[] | undefined {
  const keys = selection.keys.filter((key): key is string => key !== undefined);
  if (keys.length !== selection.keys.length) return undefined;
  const found: RegexpSelection[] = [];
  for (const item of framedSelectedValues(selection.value, keys, query.call)) {
    query.budget.visits += 1;
    if (query.budget.visits > LIMIT) return undefined;
    if (item.keys.length > 0) continue;
    const values = query.resolve(item.value);
    if (values === undefined) return undefined;
    found.push(...values.map((value) => ({ value, keys: [] })));
    if (found.length > LIMIT) return undefined;
  }
  return found;
}
