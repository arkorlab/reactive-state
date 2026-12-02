import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isExpression,
  type Node,
} from 'typescript/ast';

import { candidatesOf } from './class-candidates.ts';
import { functionSources } from './cross-functions.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { knownKeys } from './write-binding-paths.ts';
import type { Keys } from './write-declarations.ts';
import { returnedArguments } from './write-return-arguments.ts';

interface Frame {
  readonly fn: Node;
  readonly call: CallExpression;
}
interface Query {
  readonly fn: Node;
  readonly answer: Expression;
  readonly call: CallExpression;
  readonly keys: Keys;
  readonly awaited?: boolean;
  readonly awaitedAt?: readonly number[];
  readonly parents?: readonly Frame[];
}
interface Input {
  readonly value: Expression;
  readonly keys: Keys;
  readonly awaited?: boolean | undefined;
  readonly awaitedAt?: readonly number[] | undefined;
}
type Answers = (fn: Node, awaited?: boolean) => readonly Expression[];
const LIMIT = { calls: 32 } as const;
const unresolvedFiles = new WeakSet<Node>();

interface Selection {
  readonly of: Expression;
  readonly keys: Keys;
  readonly awaitedAt: readonly number[];
}

/** Previously indexed files retain unresolved factory information for other reader roots. */
export function unresolvedFactoryIn(source: Node): boolean {
  return unresolvedFiles.has(source);
}

/** Written member prefixes retain the unconsumed path and its await offsets. */
function selectedFactorySources(selection: Selection): readonly Selection[] {
  const pending: Selection[] = [];
  const values = candidatesOf(selection.of).values.filter(isExpression);
  for (const next of values) {
    if (next !== selection.of) pending.push({ ...selection, of: next });
  }
  for (let consumed = 1; consumed <= selection.keys.length; consumed += 1) {
    const selected = receiverSources(selection.of, selection.keys.slice(0, consumed));
    const awaitedAt = selection.awaitedAt
      .filter((offset) => offset >= consumed)
      .map((offset) => offset - consumed);
    for (const next of selected) {
      if (isExpression(next))
        pending.push({ of: next, keys: selection.keys.slice(consumed), awaitedAt });
    }
  }
  return pending;
}

/** Lexical aliases retain member paths and await offsets until the source call is found. */
export function factorySelections(value: Expression): readonly Selection[] {
  const pending: Selection[] = [{ of: value, keys: [], awaitedAt: [] }];
  const found: Selection[] = [];
  const seen = new Set<string>();
  while (pending.length > 0 && seen.size < LIMIT.calls) {
    const item = pending.pop();
    if (item === undefined) break;
    const selection = membersOff(item.of, []);
    const keys = [...selection.keys, ...item.keys];
    const awaitedAt = [
      ...selection.awaitedAt,
      ...item.awaitedAt.map((offset) => offset + selection.keys.length),
    ];
    const key = `${selection.of.getSourceFile().fileName}:${String(selection.of.pos)}:${JSON.stringify(keys)}:${JSON.stringify(awaitedAt)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (isCallExpression(selection.of)) {
      found.push({ of: selection.of, keys, awaitedAt });
      continue;
    }
    pending.push(...selectedFactorySources({ of: selection.of, keys, awaitedAt }));
  }
  if (pending.length > 0) unresolvedFiles.add(value.getSourceFile());
  return found;
}

/** One written answer and its selected original caller arguments. */
function inputsOf(query: Query): readonly Input[] {
  const actuals = returnedArguments(
    query.fn,
    query.answer,
    { call: query.call, borrowed: false },
    { path: knownKeys(query.keys) },
  );
  const selected = receiverSources(query.answer, query.keys).filter(isExpression);
  const projected = selected.flatMap((answer) => {
    return returnedArguments(query.fn, answer, { call: query.call, borrowed: false }).map(
      ({ value, path }) => {
        return {
          value,
          keys: path,
          awaited: path.length === 0 && query.awaitedAt?.includes(query.keys.length) === true,
          awaitedAt: query.awaitedAt
            ?.filter((offset) => offset >= query.keys.length)
            .map((offset) => offset - query.keys.length + path.length),
        };
      },
    );
  });
  const intermediate: Input[] = [];
  for (let consumed = 1; consumed <= query.keys.length; consumed += 1) {
    const sources = receiverSources(query.answer, query.keys.slice(0, consumed));
    const awaitedAt = query.awaitedAt
      ?.filter((offset) => offset >= consumed)
      .map((offset) => offset - consumed);
    for (const value of sources) {
      if (isExpression(value))
        intermediate.push({
          value,
          keys: query.keys.slice(consumed),
          awaited: awaitedAt?.includes(0) === true,
          awaitedAt,
        });
    }
  }
  const projectedIntermediate = intermediate.flatMap((item) => {
    return returnedArguments(
      query.fn,
      item.value,
      { call: query.call, borrowed: false },
      { path: knownKeys(item.keys) },
    ).map(({ value, path, consumed = 0 }) => {
      return {
        value,
        keys: [...path, ...item.keys.slice(consumed)],
        awaitedAt: item.awaitedAt
          ?.filter((offset) => offset >= consumed)
          .map((offset) => offset - consumed + path.length),
      };
    });
  });
  return [
    { value: query.answer, keys: query.keys },
    ...intermediate,
    ...projectedIntermediate,
    ...projected,
    ...actuals.map(({ value, path, consumed = 0 }) => {
      return {
        value,
        keys: [...path, ...query.keys.slice(consumed)],
        awaitedAt: query.awaitedAt
          ?.filter((offset) => offset >= consumed)
          .map((offset) => offset - consumed + path.length),
      };
    }),
  ];
}

/** Intermediate values in an actual argument retain the remaining selected path and awaits. */
function selectedInputs(input: Input): readonly Input[] {
  const found: Input[] = [];
  for (let consumed = 1; consumed <= input.keys.length; consumed += 1) {
    const values = receiverSources(input.value, input.keys.slice(0, consumed));
    const awaitedAt = input.awaitedAt
      ?.filter((offset) => offset >= consumed)
      .map((offset) => offset - consumed);
    for (const value of values) {
      if (isExpression(value)) {
        found.push({
          value,
          keys: input.keys.slice(consumed),
          awaited: awaitedAt?.includes(0) === true,
          awaitedAt,
        });
      }
    }
  }
  return found;
}

/** Forward a selected input through each enclosing factory call's original arguments. */
function forwardedInputs(input: Input, parents: readonly Frame[]): readonly Input[] {
  let values: readonly Input[] = [input];
  for (const parent of parents) {
    const projected = values.flatMap((value) => {
      return returnedArguments(
        parent.fn,
        value.value,
        { call: parent.call, borrowed: false },
        {
          path: knownKeys(value.keys),
        },
      ).map(({ value: original, path, consumed = 0 }) => {
        const keys = [...path, ...value.keys.slice(consumed)];
        const offsets =
          value.awaited === true && value.awaitedAt?.includes(0) !== true
            ? [0, ...(value.awaitedAt ?? [])]
            : value.awaitedAt;
        const awaitedAt = offsets
          ?.filter((offset) => offset >= consumed)
          .map((offset) => offset - consumed + path.length);
        return { value: original, keys, awaited: awaitedAt?.includes(0) === true, awaitedAt };
      });
    });
    const unique = new Map<string, Input>();
    for (const group of [values, projected]) {
      for (const candidate of group) {
        const at = candidate.value;
        const key = `${at.getSourceFile().fileName}:${String(at.pos)}:${String(at.end)}:${JSON.stringify(candidate.keys)}:${String(candidate.awaited)}:${JSON.stringify(candidate.awaitedAt)}`;
        unique.set(key, candidate);
      }
    }
    values = [...unique.values()];
  }
  return values;
}

/** A selected local call may itself answer with further source-known factory values. */
function nextFor(
  value: Expression,
  input: Input,
  query: Query,
  answers: Answers,
): readonly Query[] {
  const selection = membersOff(value, []);
  if (!isCallExpression(selection.of)) return [];
  const call = selection.of;
  const sources = functionSources(call.expression);
  const awaited =
    selection.awaitedAt.includes(0) ||
    input.awaited === true ||
    input.awaitedAt?.includes(0) === true ||
    (query.awaited === true &&
      query.keys.length === 0 &&
      input.keys.length === 0 &&
      selection.keys.length === 0);
  if (sources.imports.length > 0 || (awaited && sources.functions.length === 0))
    unresolvedFiles.add(call.getSourceFile());
  return sources.functions.flatMap((fn) => {
    return answers(fn, awaited).map((answer) => {
      return {
        fn,
        answer,
        call,
        keys: [...selection.keys, ...input.keys],
        awaited,
        awaitedAt: [
          ...selection.awaitedAt,
          ...(input.awaitedAt ?? []).map((offset) => offset + selection.keys.length),
        ],
        parents: [{ fn: query.fn, call: query.call }, ...(query.parents ?? [])],
      };
    });
  });
}

/** A returned lexical alias preserves the call, including possible assigned values. */
function nextQueries(input: Input, query: Query, answers: Answers): readonly Query[] {
  return candidatesOf(input.value).values.flatMap((candidate) =>
    isExpression(candidate) ? nextFor(candidate, input, query, answers) : [],
  );
}

/** Selected argument members supply further queries and original sources. */
function collectInputs(query: Query, answers: Answers, pending: Query[], found: Node[]): void {
  for (const input of inputsOf(query)) {
    const forward = forwardedInputs(input, query.parents ?? []);
    for (const forwarded of forward) {
      for (const selected of [forwarded, ...selectedInputs(forwarded)]) {
        found.push(...receiverSources(selected.value, selected.keys));
        pending.push(...nextQueries(selected, query, answers));
      }
    }
  }
}

/** A bounded chain of local synchronous factory answers keeps original caller arguments. */
export function factoryAnswerSources(first: Query, answers: Answers): readonly Node[] {
  const pending: Query[] = [first];
  const seen = new Set<string>();
  const found: Node[] = [];
  while (pending.length > 0 && seen.size < LIMIT.calls) {
    const query = pending.pop();
    if (query === undefined) break;
    const frames = query.parents?.map(({ call }) => [call.getSourceFile().fileName, call.pos]);
    const ask = `${query.call.getSourceFile().fileName}:${String(query.call.pos)}:${query.answer.getSourceFile().fileName}:${String(query.answer.pos)}:${JSON.stringify(query.keys)}:${JSON.stringify(frames)}:${String(query.awaited)}:${JSON.stringify(query.awaitedAt)}`;
    if (seen.has(ask)) continue;
    seen.add(ask);
    collectInputs(query, answers, pending, found);
  }
  if (pending.length > 0) {
    unresolvedFiles.add(first.call.getSourceFile());
  }
  return found;
}
