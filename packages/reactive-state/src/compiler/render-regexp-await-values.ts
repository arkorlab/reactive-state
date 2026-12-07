import {
  type AwaitExpression,
  type CallExpression,
  type Expression,
  type Identifier,
  isAwaitExpression,
  isCallExpression,
  isIdentifier,
  isNewExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { eventHelperAnswers } from './event-helper-returns.ts';
import { eventMemberParameterInputs } from './event-parameter-selections.ts';
import { eventPromiseExecutorInputs, eventThenableInputs } from './event-promise-executors.ts';
import { eventPromiseRaceInputs } from './event-promise-race-inputs.ts';
import { eventPromiseThenAnswers } from './event-promise-then-answers.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedSourceValues } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { promiseTryAnswers, tryProjectionOverflow } from './multipart-promise-candidates.ts';
import { raceFulfillmentInputs } from './multipart-race-inputs.ts';
import { regexpAwaitedArrayFields } from './render-regexp-array-fields.ts';
import { regexpAssignments } from './render-regexp-assignments.ts';
import { regexpBatchFields } from './render-regexp-batch-selections.ts';
import { borrowedFulfillment } from './render-regexp-borrowed-forward.ts';
import { regexpCallArguments } from './render-regexp-call-arguments.ts';
import { regexpConstructionAnswers } from './render-regexp-construction-returns.ts';
import { regexpContinuationInputs } from './render-regexp-continuation-inputs.ts';
import { regexpIteratorSelections } from './render-regexp-iterator-sources.ts';
import { regexpMemberSelection } from './render-regexp-member-selection.ts';
import { regexpPromiseReceiver } from './render-regexp-promise-receiver.ts';
import { regexpRejectionAnswers } from './render-regexp-rejection-answers.ts';
import { regexpTrySelections } from './render-regexp-try-selections.ts';
import { unknownSlotInputs } from './render-regexp-unknown-slots.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);
const LIMIT = { visits: 2048 } as const;

/** Explicit fulfillment retains possible original native values without awaiting contained fields. */
export function regexpAwaitedValues(expression: Expression): readonly Expression[] | undefined {
  return regexpAwaitedResolver()(expression);
}

/** Independent selections share one bounded fulfillment walk. */
export function regexpAwaitedResolver(): (value: Expression) => readonly Expression[] | undefined {
  const budget = { visits: 0, active: new Set<Expression>() };
  return (value) => awaitedValues(value, budget);
}

/** Recursive callback projection shares a finite work budget and fails closed on cycles. */
function awaitedValues(
  expression: Expression,
  budget: { visits: number; active: Set<Expression> },
): readonly Expression[] | undefined {
  if (budget.active.has(expression)) return undefined;
  budget.active.add(expression);
  try {
    return collectAwaited(expression, budget);
  } finally {
    budget.active.delete(expression);
  }
}

/** The worklist retains each original source without re-expanding a visited expression. */
function collectAwaited(
  expression: Expression,
  budget: { visits: number; active: Set<Expression> },
): readonly Expression[] | undefined {
  const pending = [expression];
  const seen = new Set<Expression>();
  const found: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    budget.visits += 1;
    if (budget.visits > LIMIT.visits) return undefined;
    found.push(value);
    const inputs = awaitedInputSources(value, budget);
    if (inputs === undefined) return undefined;
    pending.push(...inputs);
  }
  return found;
}

/** Each original source contributes possible selected, settled and lexical inputs. */
function awaitedInputSources(
  value: Expression,
  budget: { visits: number; active: Set<Expression> },
): readonly Expression[] | undefined {
  const selected = awaitedSelectedInputs(value, budget);
  const iterated = iteratorInputs(value);
  const calls = isCallExpression(value) ? awaitedCallInputs(value, budget) : [];
  const constructed =
    isNewExpression(value) || isCallExpression(value) ? regexpConstructionAnswers(value) : [];
  if (
    selected === undefined ||
    iterated === undefined ||
    calls === undefined ||
    constructed === undefined
  )
    return undefined;
  return [
    ...constructed,
    ...selected,
    ...iterated,
    ...settlementInputs(value),
    ...(isAwaitExpression(value) ? [value.expression] : []),
    ...(framedSourceValues(value) ?? []),
    ...(isIdentifier(value) ? identifierInputs(value) : []),
    ...calls,
  ];
}

/** Native call fulfillments and forwarded callbacks keep original source nodes. */
function awaitedCallInputs(
  value: CallExpression,
  budget: { visits: number; active: Set<Expression> },
): readonly Expression[] | undefined {
  if (tryProjectionOverflow(value)) return undefined;
  const tried = promiseTryAnswers(value);
  const array = regexpAwaitedArrayFields(value, [], value);
  if (array === undefined) return undefined;
  const forwarded = regexpContinuationInputs(value, (receiver) => awaitedValues(receiver, budget));
  const rejection = regexpRejectionAnswers(value);
  if (rejection === undefined) return undefined;
  const raced = raceFulfillmentInputs(value);
  if (forwarded === undefined || raced === undefined) return undefined;
  const input = nativePrefixArguments(value, RESOLVES, 1)?.[0];
  const borrowed = borrowedFulfillment(value);
  if (borrowed === null) return undefined;
  return [
    ...array,
    ...forwarded,
    ...tried,
    ...rejection,
    ...(borrowed === undefined ? [] : [borrowed]),
    ...raced,
    ...eventPromiseRaceInputs(value),
    ...eventPromiseThenAnswers(value, regexpPromiseReceiver),
    ...(input === undefined ? [] : [input]),
    ...eventHelperAnswers(value, true),
    ...regexpCallArguments(value, true),
  ];
}

/** Source-written thenables and native executor fulfillment retain their original values. */
function settlementInputs(value: Expression): readonly Expression[] {
  const thenable = eventThenableInputs(value);
  return isNewExpression(value) ? [...thenable, ...eventPromiseExecutorInputs(value)] : thenable;
}

/** Lexical aliases retain original plain inputs without unwrapping a selected member. */
function identifierInputs(value: Identifier): readonly Expression[] {
  const initial = initializerOf(value);
  return [
    ...(initial === undefined ? [] : [initial]),
    ...eventMemberParameterInputs(value),
    ...regexpAssignments(value)
      .filter((source) => source.keys.length === 0)
      .map((source) => source.value),
  ];
}

/** An unresolved bounded fulfillment remains a possible native source. */
export function regexpAwaitedSource(
  expression: Expression,
  accepts: (answer: Expression) => boolean,
): boolean {
  const answers = regexpAwaitedValues(expression);
  return answers === undefined || answers.some((answer) => accepts(answer));
}

/** Explicit fulfillment unwraps an iterator payload only after its selected member path. */
function iteratorInputs(value: Expression): readonly Expression[] | undefined {
  const selected = regexpIteratorSelections(value, []);
  if (selected === undefined) return undefined;
  const found: Expression[] = [];
  for (const source of selected) {
    const keys = source.keys.filter((key): key is string => key !== undefined);
    if (keys.length !== source.keys.length) return undefined;
    for (const each of framedSelectedValues(source.value, keys, value)) {
      if (each.keys.length === 0) found.push(each.value);
    }
  }
  return found;
}

/**
 * A separately awaited selected field keeps both fulfillment boundaries and its original path; an
 * index the compile cannot read selects any element of a fresh array where it answers a number
 * (`unknownSlotInputs`), and fails closed otherwise.
 */
function awaitedSelectedInputs(
  value: Expression,
  budget: { visits: number; active: Set<Expression> },
): readonly Expression[] | undefined {
  const selected = regexpMemberSelection(value);
  if (selected.keys.length === 0) return [];
  const keys = selected.keys.filter((key): key is string => key !== undefined);
  // An index it cannot read selects any element of a fresh array where it answers a number.
  if (keys.length !== selected.keys.length) return unknownSlotInputs(value, value);
  const array = regexpAwaitedArrayFields(selected.value, keys, value);
  if (array === undefined) return undefined;
  const found: Expression[] = [...array];
  for (const source of framedSelectedValues(selected.value, keys, value)) {
    if (source.keys.length === 0) {
      found.push(source.value);
      continue;
    }
    const root = unwrapped(source.value);
    if (!isAwaitExpression(root) || source.keys.length === 0) continue;
    const answers = awaitedWrapperAnswers(root, source.keys, value, budget);
    if (answers === undefined) return undefined;
    found.push(...answers);
  }
  return found;
}

/** Fulfilled wrapper results retain continuation, batch and try member inputs. */
function awaitedWrapperAnswers(
  root: AwaitExpression,
  keys: readonly string[],
  point: Expression,
  budget: { visits: number; active: Set<Expression> },
): readonly Expression[] | undefined {
  const answers = awaitedValues(root.expression, budget);
  if (answers === undefined) return undefined;
  const found: Expression[] = [];
  for (const answer of answers) {
    const selected = framedSelectedValues(answer, keys, point);
    if (budget.visits + found.length + selected.length > LIMIT.visits) return undefined;
    found.push(...selected.flatMap((source) => (source.keys.length === 0 ? [source.value] : [])));
    if (!isCallExpression(answer)) continue;
    const forwarded = regexpContinuationInputs(
      answer,
      (receiver) => awaitedValues(receiver, budget),
      keys,
      true,
    );
    const batch = regexpBatchFields(answer, keys, point, (item) => awaitedValues(item, budget));
    const tried = regexpTrySelections(answer, keys, (item) => awaitedValues(item, budget), true);
    if (forwarded === undefined || batch === undefined || tried === undefined) return undefined;
    found.push(...forwarded, ...batch, ...tried.map((item) => item.value));
  }
  return found;
}
