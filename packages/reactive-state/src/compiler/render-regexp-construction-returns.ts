import {
  type CallExpression,
  type Expression,
  type NewExpression,
  type Node,
  isExpression,
  isNewExpression,
} from 'typescript/ast';

import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { receiverSources } from './receiver-sources.ts';
import { regexpConstructionCallables } from './render-regexp-construction-callables.ts';
import { regexpExplicitSuperAnswers } from './render-regexp-explicit-super.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';
import { regexpSuperArguments } from './render-regexp-super-arguments.ts';
import { callableAnswers } from './write-call-returns.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { returnedArguments, returnedConstructionArguments } from './write-return-arguments.ts';

const REFLECT_CONSTRUCT: ReadonlySet<string> = new Set(['Reflect.construct']);
const LIMIT = 2048;

/** Source constructors return their original written object, regardless of the newTarget. */
export function regexpConstructionAnswers(
  call: NewExpression | CallExpression,
  originalTarget?: Expression,
): readonly Expression[] | undefined {
  const reflected = isNewExpression(call)
    ? undefined
    : nativePrefixArguments(call, REFLECT_CONSTRUCT, 2);
  const target = originalTarget ?? (isNewExpression(call) ? call.expression : reflected?.[0]);
  if (target === undefined) return unreadConstruction(call);
  const functions = regexpConstructionCallables(target);
  if (functions === undefined || functions.length > LIMIT) return undefined;
  const given = isNewExpression(call) ? [] : reflectedInputs(call, reflected?.[1]);
  if (given === undefined && functions.length > 0) return undefined;
  const superAnswers = regexpExplicitSuperAnswers(target);
  if (superAnswers === undefined) return undefined;
  const forwarded = regexpSuperArguments(target, call, given ?? [], []);
  if (forwarded === undefined) return undefined;
  const result: Expression[] = [
    ...superAnswers,
    ...forwarded.flatMap((each) => {
      return each.keys.length === 0
        ? [each.value]
        : receiverSources(each.value, each.keys as readonly string[]).filter(isExpression);
    }),
  ];
  for (const fn of functions) {
    const answers = callableAnswers(fn);
    for (const answer of answers) {
      result.push(answer, ...actualAnswers(fn, answer, call, given));
      if (result.length > LIMIT) return undefined;
    }
  }
  return result;
}

/** An ordinary call has no constructed answer; an unread reflected frame may have one. */
function unreadConstruction(call: NewExpression | CallExpression): [] | undefined {
  return !isNewExpression(call) &&
    call.arguments.length > 0 &&
    nativePrefixArguments(call, REFLECT_CONSTRUCT, 0) !== undefined
    ? undefined
    : [];
}

/** A rest or contained argument cannot replace the constructed value itself. */
function actualAnswers(
  fn: Node,
  answer: Expression,
  call: NewExpression | CallExpression,
  given: readonly Expression[] | undefined,
): readonly Expression[] {
  const values = isNewExpression(call)
    ? returnedConstructionArguments(fn, answer, call, { path: [], elements: false })
    : returnedArguments(fn, answer, { call, borrowed: false, given: given ?? [] });
  return values.flatMap((actual) => {
    if (actual.contained === true) return [];
    return actual.path.length === 0
      ? [actual.value]
      : receiverSources(actual.value, actual.path).filter(isExpression);
  });
}

/** A finite Reflect.construct argument list keeps the original actual expressions. */
function reflectedInputs(
  call: CallExpression,
  input: Expression | undefined,
): readonly Expression[] | undefined {
  if (input === undefined) return undefined;
  const values = framedAppliedArguments(call, input);
  if (values === undefined) return undefined;
  const prefix = framedArgumentPrefix(call, values, Infinity);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/** Selected constructor results retain their original result and selected formal argument paths. */
export function regexpConstructionSelections(
  call: NewExpression | CallExpression,
  keys: RegexpSelection['keys'],
  originalTarget?: Expression,
): readonly RegexpSelection[] | undefined {
  if (keys.length === 0) return [];
  const reflected = isNewExpression(call)
    ? undefined
    : nativePrefixArguments(call, REFLECT_CONSTRUCT, 2);
  const target = originalTarget ?? (isNewExpression(call) ? call.expression : reflected?.[0]);
  if (target === undefined) return unreadConstruction(call);
  const functions = regexpConstructionCallables(target);
  if (functions === undefined) return undefined;
  if (functions.length === 0) return [];
  const names = keys.filter((each): each is string => each !== undefined);
  if (functions.length > LIMIT || names.length !== keys.length) return undefined;
  const given = isNewExpression(call) ? [] : reflectedInputs(call, reflected?.[1]);
  if (given === undefined) return undefined;
  const superAnswers = regexpExplicitSuperAnswers(target);
  if (superAnswers === undefined) return undefined;
  const forwarded = regexpSuperArguments(target, call, given, names);
  if (forwarded === undefined) return undefined;
  const selected = selectedAnswers(call, functions, given, names);
  return selected === undefined
    ? undefined
    : [...selected, ...superAnswers.map((value) => ({ value, keys: names })), ...forwarded];
}

/** Apply a selected result path to each original lexical answer and formal input. */
function selectedAnswers(
  call: NewExpression | CallExpression,
  functions: readonly Node[],
  given: readonly Expression[],
  names: readonly string[],
): readonly RegexpSelection[] | undefined {
  const found: RegexpSelection[] = [];
  for (const fn of functions) {
    for (const answer of callableAnswers(fn)) {
      found.push(
        { value: answer, keys: names },
        ...selectedActuals(call, fn, answer, { given, names }),
      );
      if (found.length > LIMIT) return undefined;
    }
  }
  return found;
}

/** Original actual values retain any member path left after selecting the returned rest shell. */
function selectedActuals(
  call: NewExpression | CallExpression,
  fn: Node,
  answer: Expression,
  selection: { given: readonly Expression[]; names: readonly string[] },
): readonly RegexpSelection[] {
  const { given, names } = selection;
  const actuals = isNewExpression(call)
    ? returnedConstructionArguments(fn, answer, call, { path: names, elements: false })
    : returnedArguments(fn, answer, { call, borrowed: false, given }, { path: names });
  const found: RegexpSelection[] = [];
  for (const actual of actuals) {
    if (actual.contained === true) continue;
    found.push({
      value: actual.value,
      keys: [...actual.path, ...names.slice(actual.consumed ?? 0)],
    });
  }
  return found;
}

/** An exhausted source enumeration conservatively prevents sharing. */
export function regexpConstructionSource(
  call: NewExpression | CallExpression,
  test: (value: Expression) => boolean,
): boolean {
  const answers = regexpConstructionAnswers(call);
  return answers === undefined || answers.some((answer) => test(answer));
}
