import {
  type CallExpression,
  type Expression,
  type Node,
  isCallExpression,
  isExpression,
  isArrowFunction,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isVariableDeclaration,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { borrowedCalleeOf } from './cross-calls.ts';
import { functionSources } from './cross-functions.ts';
import { arrayProjectedViews } from './framed-array-projections.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedSelectedMembers } from './framed-forwarded-selections.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { yieldedAnswers } from './generator-yields.ts';
import { multipartMapperInputs } from './multipart-mapper-inputs.ts';
import { sourceHelperAnswers } from './multipart-promise-candidates.ts';
import { receiverSources } from './receiver-sources.ts';
import { selectedThisKeys } from './write-array-mapper-this-origins.ts';
import { callableAnswers } from './write-call-returns.ts';
import { mapperBranchValues } from './write-mapper-branch-values.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const ALL: ReadonlySet<string> = new Set(['Promise.all']);
const SETS: ReadonlySet<string> = new Set(['Set']);
const ARRAY_FROM_INPUTS = 3;
const ARRAY_FROM: ReadonlySet<string> = new Set(['Array.from']);
const OBJECT_VALUES: ReadonlySet<string> = new Set(['Object.values']);
/** These native producers have dedicated source readers and ignore arguments past their own slots. */
const NATIVE_PRODUCERS: ReadonlySet<string> = new Set([
  ...ARRAY_FROM,
  ...OBJECT_VALUES,
  ...ALL,
  'Promise.allSettled',
  'Promise.any',
  'Promise.race',
  'Promise.reject',
  'Promise.resolve',
  'Promise.try',
]);
const INPUT_LIMIT = 2048;

/** A native promise or iterable producer remains recognizable when its argument list is opaque. */
export function callsNativeProducer(call: CallExpression, names: ReadonlySet<string>): boolean {
  if (framedNativeConstructor(call.expression, names)) return true;
  const bound = boundCallOf(call);
  if (bound !== undefined && framedNativeConstructor(bound.source, names)) return true;
  const borrowed = borrowedCalleeOf(call);
  return (
    borrowed?.sources.some(
      (source) => source.keys.length === 0 && framedNativeConstructor(source.value, names),
    ) === true
  );
}

/** Every source-visible native Promise.all input may supply its rejection reason. */
export function allRejectionInputs(value: CallExpression): readonly Expression[] | undefined {
  const prefix = nativePrefixArguments(value, ALL, 1);
  if (prefix === undefined && callsNativeProducer(value, ALL)) return undefined;
  const input = prefix?.[0];
  return input === undefined ? [] : iterableRejectionInputs(input, value);
}

/** Source-known iterable elements may each supply a rejection reason. */
export function iterableRejectionInputs(
  input: Expression,
  point: CallExpression,
): readonly Expression[] | undefined {
  const pending: Expression[] = [input];
  const seen = new Set<Expression>();
  const found: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const current = unwrapped(next);
    if (seen.has(current)) continue;
    seen.add(current);
    if (seen.size > INPUT_LIMIT || pending.length + found.length > INPUT_LIMIT) return undefined;
    if (collectIterableSources(current, pending, found)) return undefined;
    pending.push(
      ...receiverSources(current, [])
        .filter(isExpression)
        .filter((source) => unwrapped(source) !== current),
    );
    const choices = framedSelectedMembers(current, [], point);
    for (const choice of choices) {
      if (choice.keys.length > 0 || unwrapped(choice.value) === current) continue;
      found.push(choice.value);
      pending.push(choice.value);
    }
    if (pending.length + found.length > INPUT_LIMIT) return undefined;
  }
  return found;
}

/** A source-known native collection or producer contributes possible original elements. */
function collectIterableSources(
  current: Expression,
  pending: Expression[],
  found: Expression[],
): boolean {
  if (isNewExpression(current) && framedNativeConstructor(current.expression, SETS)) {
    const source = framedArgumentPrefix(current, current.arguments ?? [], 1).values[0];
    if (source !== undefined) pending.push(source);
  }
  if (!isCallExpression(current)) return false;
  pending.push(...sourceHelperAnswers(current));
  const yielded = functionSources(current.expression).functions.flatMap((fn) => yieldedAnswers(fn));
  pending.push(...yielded);
  found.push(...yielded);
  if (collectArraySource(current, pending, found)) return true;
  collectObjectValues(current, pending, found);
  if (!callsNativeProducer(current, NATIVE_PRODUCERS))
    found.push(...current.arguments.filter(isExpression));
  return false;
}

/** Source arrays and written mapper answers can supply native Array.from or mapped inputs. */
function collectArraySource(
  current: CallExpression,
  pending: Expression[],
  found: Expression[],
): boolean {
  const prefix = nativePrefixArguments(current, ARRAY_FROM, ARRAY_FROM_INPUTS);
  const inputs = prefix ?? nativePrefixArguments(current, ARRAY_FROM, 2);
  const source = (inputs ?? nativePrefixArguments(current, ARRAY_FROM, 1))?.[0];
  if (source !== undefined) pending.push(source);
  const mapped = arrayFromAnswers(inputs?.[1], prefix);
  if (mapped === undefined) return true;
  const projected = (arrayProjectedViews(current, undefined, () => false) ?? []).map(
    (view) => view.value,
  );
  const original = multipartMapperInputs(current);
  if (original === undefined) return true;
  pending.push(...mapped, ...projected, ...original);
  found.push(...mapped, ...projected, ...original);
  return false;
}

/** A native Array.from mapper receives its explicit thisArg only as an ordinary function. */
function arrayFromAnswers(
  mapper: Expression | undefined,
  prefix: readonly Expression[] | undefined,
): readonly Expression[] | undefined {
  if (mapper === undefined) return [];
  const result: Expression[] = [];
  for (const fn of functionSources(mapper).functions) {
    const answers = callableAnswers(fn, true);
    if (isArrowFunction(fn)) result.push(...answers);
    else {
      for (const answer of answers) {
        const values = receiverAnswerBranches(answer, fn, prefix);
        if (values === undefined) return undefined;
        result.push(...values);
      }
    }
  }
  return result;
}

/** Resolve the observable return branches in the original callback's receiver frame. */
function receiverAnswerBranches(
  answer: Expression,
  fn: Node,
  prefix: readonly Expression[] | undefined,
): readonly Expression[] | undefined {
  const branches = mapperBranchValues(answer, fn);
  if (branches === undefined) return undefined;
  const receiver = prefix?.[2];
  const result: Expression[] = [];
  for (const branch of branches) {
    const path = selectedThisKeys(branch, fn);
    if (path === undefined) result.push(branch);
    else if (prefix === undefined) return undefined;
    else if (receiver !== undefined) result.push(...mapperReceiverValues(receiver, path));
  }
  return result;
}

/** Select only the receiver member named by the written mapper return. */
function mapperReceiverValues(
  receiver: Expression,
  path: readonly string[],
): readonly Expression[] {
  return path.length === 0 ? [receiver] : receiverSources(receiver, path).filter(isExpression);
}

/** Native enumeration can supply both data values and written getter answers. */
function collectObjectValues(
  current: CallExpression,
  pending: Expression[],
  found: Expression[],
): void {
  const source = nativePrefixArguments(current, OBJECT_VALUES, 1)?.[0];
  if (source === undefined) return;
  const values = [
    ...receiverSources(source, [undefined]).filter(isExpression),
    ...getterAnswers(source),
  ];
  pending.push(...values);
  found.push(...values);
}

/** A source-known Object.values getter contributes the value it returns. */
function getterAnswers(input: Expression): readonly Expression[] {
  let value = unwrapped(input);
  const seen = new Set<Expression>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const binding = frameBindingOf(value);
    if (
      binding?.keys.length !== 0 ||
      !isVariableDeclaration(binding.binding) ||
      binding.binding.initializer === undefined
    )
      return [];
    value = unwrapped(binding.binding.initializer);
  }
  return isObjectLiteralExpression(value)
    ? value.properties
        .filter(isGetAccessorDeclaration)
        .flatMap((getter) => callableAnswers(getter, true))
    : [];
}
