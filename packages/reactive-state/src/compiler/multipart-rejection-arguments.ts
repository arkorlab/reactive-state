import {
  type CallExpression,
  type Expression,
  isAwaitExpression,
  isBinaryExpression,
  isConditionalExpression,
  SyntaxKind,
  isCallExpression,
  isExpression,
  isIdentifier,
  isVariableDeclaration,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { takenApart } from './write-binding-paths.ts';
import { callableAnswers } from './write-call-returns.ts';
import type { Keys } from './write-declarations.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { returnedArguments } from './write-return-arguments.ts';

const REJECT: ReadonlySet<string> = new Set(['Promise.reject']);
const LIMIT = { inputs: 2048, candidates: 2048 } as const;

interface Input {
  readonly value: Expression;
  readonly keys: Keys;
  readonly fallback?: true;
}

/** A helper's rejected formal or source-written alias retains the values passed at this call. */
export function forwardedRejectionArguments(
  call: CallExpression,
): readonly Expression[] | undefined {
  const values = new Set<Expression>();
  const budget = { inputs: 0 };
  for (const fn of functionSources(call.expression).functions) {
    for (const answer of callableAnswers(fn, true)) {
      let value = unwrapped(answer);
      while (isAwaitExpression(value)) value = unwrapped(value.expression);
      if (!isCallExpression(value)) continue;
      const rejected = nativePrefixArguments(value, REJECT, 1)?.[0];
      if (rejected === undefined) continue;
      const projected = rejectedAliases(rejected, fn, call, budget);
      if (projected === undefined || !retainCandidates(values, projected)) return undefined;
    }
  }
  return [...values];
}

/** Follow original aliases and assignments without losing their selected member paths. */
function rejectedAliases(
  rejected: Expression,
  fn: Node,
  call: CallExpression,
  budget: { inputs: number },
): readonly Expression[] | undefined {
  const pending: Input[] = [{ value: rejected, keys: [] }];
  const seen = new Map<Expression, Set<string>>();
  const values = new Set<Expression>();
  for (let input = pending.pop(); input !== undefined; input = pending.pop()) {
    const value = unwrapped(input.value);
    if (seenInput(seen, value, input)) continue;
    budget.inputs += 1;
    if (budget.inputs > LIMIT.inputs) return undefined;
    if (input.fallback === true && !collectFallback(value, input.keys, values, pending))
      return undefined;
    if (!collectActuals(value, input.keys, { fn, call }, values)) return undefined;
    pending.push(
      ...aliasInputs(value, input.keys).map((next) =>
        input.fallback === true ? { ...next, fallback: true as const } : next,
      ),
    );
  }
  return [...values];
}

/** Project caller arguments while retaining the finite selected path. */
function collectActuals(
  value: Expression,
  keys: Keys,
  context: { readonly fn: Node; readonly call: CallExpression },
  values: Set<Expression>,
): boolean {
  const actuals = returnedArguments(context.fn, value, { call: context.call, borrowed: false });
  for (const actual of actuals) {
    const selected = [...actual.path, ...keys];
    const found =
      selected.length === 0
        ? [actual.value]
        : receiverSources(actual.value, selected).filter(isExpression);
    if (!retainCandidates(values, found)) return false;
  }
  return true;
}

/** Overlapping defaults and forwarded arguments share one candidate and one budget slot. */
function retainCandidates(values: Set<Expression>, candidates: readonly Expression[]): boolean {
  for (const value of candidates) {
    values.add(value);
    if (values.size > LIMIT.candidates) return false;
  }
  return true;
}

/** The same value may be visited with a different path or fallback status. */
function seenInput(seen: Map<Expression, Set<string>>, value: Expression, input: Input): boolean {
  const known = seen.get(value) ?? new Set<string>();
  const key = JSON.stringify([input.keys, input.fallback ?? false]);
  if (known.has(key)) return true;
  known.add(key);
  seen.set(value, known);
  return false;
}

/** Retain a selected fallback and its possible written branches. */
function collectFallback(
  value: Expression,
  keys: Keys,
  values: Set<Expression>,
  pending: Input[],
): boolean {
  const selected = keys.length === 0 ? [value] : receiverSources(value, keys).filter(isExpression);
  if (!retainCandidates(values, selected)) return false;
  pending.push(...fallbackBranches(value, keys));
  return true;
}

/** Written initializers and later assignments preserve their selected paths. */
function aliasInputs(value: Expression, keys: Keys): readonly Input[] {
  const selection = membersOff(value, []);
  if (!isIdentifier(selection.of)) return [];
  const found: Input[] = [];
  const selected = frameBindingOf(selection.of);
  if (selected !== undefined && isVariableDeclaration(selected.binding)) {
    if (selected.binding.initializer !== undefined)
      found.push({
        value: selected.binding.initializer,
        keys: [...selected.keys, ...selection.keys, ...keys],
      });
    for (const fallback of takenApart(selected.binding.name, selection.of.text).defaults)
      found.push(...fallbackInputs(fallback.value, [...fallback.keys, ...selection.keys, ...keys]));
  }
  for (const assigned of framedAssignedSources(selection.of))
    found.push({ value: assigned.value, keys: [...assigned.keys, ...selection.keys, ...keys] });
  return found;
}

/** Resolve selected fields of a default before projecting its referenced formal inputs. */
function fallbackInputs(value: Expression, keys: Keys): readonly Input[] {
  if (keys.length === 0) return [{ value, keys, fallback: true }];
  return [
    { value, keys, fallback: true },
    ...receiverSources(value, keys)
      .filter(isExpression)
      .map((selected) => ({ value: selected, keys: [], fallback: true as const })),
  ];
}

/** Both written outcomes of a fallback can supply the rejection value. */
function fallbackBranches(value: Expression, keys: Keys): readonly Input[] {
  if (isConditionalExpression(value))
    return [
      { value: value.whenTrue, keys, fallback: true },
      { value: value.whenFalse, keys, fallback: true },
    ];
  if (!isBinaryExpression(value)) return [];
  if (
    ![
      SyntaxKind.AmpersandAmpersandToken,
      SyntaxKind.BarBarToken,
      SyntaxKind.QuestionQuestionToken,
    ].includes(value.operatorToken.kind)
  )
    return [];
  return [value.left, value.right].map((source) => ({ value: source, keys, fallback: true }));
}
