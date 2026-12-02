import {
  type ArrayLiteralExpression,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isCallExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isOmittedExpression,
  isParameterDeclaration,
  isSpreadElement,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { isAnswering, parametersOf } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { functionNodes } from './cross-functions.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { constantInitializer } from './framed-sources.ts';
import { definedArgument, type MetadataSource } from './input-bindings.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { branchArms } from './write-branch-arms.ts';
import { type CallFrame, frameInto } from './write-call-frames.ts';
import { declaringOf } from './write-declarations.ts';
import { formalArguments } from './write-return-arguments.ts';
import type { UntracedValue } from './write-untraced-arguments.ts';

export interface CollectionHelper {
  readonly actual: Identifier;
  readonly formal: Identifier;
  readonly fn: Node;
  readonly call: CallExpression;
}

/** Each collection handed whole to a written local helper, in its exact invocation. */
const HELPERS = new WeakMap<CallExpression, readonly CollectionHelper[]>();
const HELPER_FRAMES = new WeakSet<CallFrame>();
const PARAMETER_SLOTS = new WeakMap<ParameterDeclaration, number>();

interface HelperArguments {
  readonly fixed: readonly Expression[];
  readonly unknown: boolean;
  readonly possible: Map<number, readonly Expression[]>;
  /** The default proof cache shares this weakly keyed call record’s lifetime. */
  defaultBindings?: MetadataSource['bindings'];
}
const HELPER_ARGUMENTS = new WeakMap<CallExpression, HelperArguments>();
const SPREAD_ELEMENTS = new WeakMap<Expression, readonly Expression[]>();

export function collectionHelpers(call: CallExpression): readonly CollectionHelper[] {
  const found = HELPERS.get(call);
  if (found !== undefined) return found;
  const links = helperLinks(call);
  HELPERS.set(call, links);
  return links;
}

/** Actuals before an unresolved spread keep their positions across the helper boundary. */
function helperArguments(call: CallExpression): HelperArguments {
  let known = HELPER_ARGUMENTS.get(call);
  if (known !== undefined) return known;
  const prefix: ReturnType<typeof framedArgumentPrefix> = call.arguments.some((argument) =>
    isSpreadElement(argument),
  )
    ? framedArgumentPrefix(call, call.arguments, Infinity)
    : { values: call.arguments, unknown: false };
  const fixed =
    prefix.knownLength === undefined ? prefix.values : prefix.values.slice(0, prefix.knownLength);
  known = { fixed, unknown: prefix.unknown, possible: new Map() };
  HELPER_ARGUMENTS.set(call, known);
  return known;
}

function helperLinks(call: CallExpression): readonly CollectionHelper[] {
  const callee = unwrapped(call.expression);
  if (!isIdentifier(callee)) return [];
  const declared = declaringOf(callee);
  if (declared?.own === undefined && declared?.variable?.initializer === undefined) return [];
  const given = helperArguments(call).fixed.map((argument) => unwrapped(argument));
  if (given.every((argument) => !isIdentifier(argument))) return [];
  const links: CollectionHelper[] = [];
  for (const fn of functionNodes(callee)) {
    if (
      !isAnswering(fn) ||
      fn.body === undefined ||
      (!isArrowFunction(fn) && !isGetAccessorDeclaration(fn) && fn.asteriskToken !== undefined)
    )
      continue;
    for (const [slot, formal] of parametersOf(fn).entries()) {
      PARAMETER_SLOTS.set(formal, slot);
      const actual = given[slot];
      if (
        actual !== undefined &&
        isIdentifier(actual) &&
        isIdentifier(formal.name) &&
        formal.dotDotDotToken === undefined
      ) {
        links.push({ actual, formal: formal.name, fn, call });
      }
    }
  }
  return links;
}

/** Each frame keeps the listed actuals at this site, including payloads in other formals. */
export function helperFrame(
  helper: CollectionHelper,
  outer: CallFrame | undefined,
): CallFrame | undefined {
  for (let active = outer; active !== undefined; active = active.outer) {
    if (active.fn === helper.fn && active.call.call === helper.call) return undefined;
  }
  const frame: CallFrame = {
    fn: helper.fn,
    call: { call: helper.call, borrowed: false },
    held: outer?.held ?? (() => []),
    ...(outer !== undefined && { outer }),
  };
  HELPER_FRAMES.add(frame);
  return frame;
}

/** Written elements of an opaque spread carrier supplement the carrier itself. */
function spreadElements(expression: Expression): readonly Expression[] {
  const known = SPREAD_ELEMENTS.get(expression);
  if (known !== undefined) return known;
  const elements: Expression[] = [];
  const seen = new Set<Expression>();
  const pending = [expression];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const value = unwrapped(each);
    if (seen.has(value)) continue;
    seen.add(value);
    const arms = branchArms(value);
    if (arms !== undefined) pending.push(...arms);
    else if (isIdentifier(value)) {
      const initializer = constantInitializer(value);
      if (initializer !== undefined) pending.push(initializer);
    } else if (isArrayLiteralExpression(value)) collectSpreadElements(value, elements, pending);
  }
  SPREAD_ELEMENTS.set(expression, elements);
  return elements;
}

/** Collect the elements a written spread array supplies, without opening a nested array value. */
function collectSpreadElements(
  array: ArrayLiteralExpression,
  elements: Expression[],
  pending: Expression[],
): void {
  for (const element of array.elements) {
    if (isSpreadElement(element)) pending.push(element.expression);
    else if (!isOmittedExpression(element)) elements.push(element);
  }
}

/** Preserve the uncertain slot's original carriers and any values written past its known prefix. */
function possibleArguments(
  call: CallExpression,
  info: HelperArguments,
  slot: number,
): readonly Expression[] {
  if (!info.unknown) return [];
  let found = info.possible.get(slot);
  if (found === undefined) {
    const sources = new Set<Expression>();
    for (const value of nativeArgumentAt(call, call.arguments, slot)) {
      sources.add(value);
      if (isSpreadElement(value.parent)) {
        for (const element of spreadElements(value)) sources.add(element);
      }
    }
    found = [...sources];
    info.possible.set(slot, found);
  }
  return found;
}

/** Retain every written positional candidate where a collection helper loses its exact frame. */
export function collectionHelperActuals(call: CallExpression): readonly Expression[] {
  const info = helperArguments(call);
  const values = new Set(info.fixed);
  for (const input of call.arguments) {
    if (isSpreadElement(input)) {
      values.add(input.expression);
      for (const element of spreadElements(input.expression)) values.add(element);
    } else values.add(input);
  }
  return [...values];
}

/** Helper defaults run in the callee; an actual expression belongs to its caller. */
function helperFormalValues(
  frame: CallFrame,
  formal: ParameterDeclaration,
): readonly UntracedValue[] | undefined {
  if (
    !HELPER_FRAMES.has(frame) ||
    !isIdentifier(formal.name) ||
    formal.dotDotDotToken !== undefined
  )
    return undefined;
  const slot = PARAMETER_SLOTS.get(formal);
  const { call } = frame.call;
  if (slot === undefined || !isCallExpression(call)) return undefined;
  const info = helperArguments(call);
  const actual = info.fixed[slot];
  const supplied = actual === undefined ? possibleArguments(call, info, slot) : [actual];
  const values = supplied.map((value) => ({ value, frames: frame.outer }));
  const { initializer } = formal;
  if (initializer === undefined) return values;
  info.defaultBindings ??= new Map();
  if (!definedArgument(actual, info.defaultBindings))
    values.push({ value: initializer, frames: frame });
  return values;
}

/** What one formal read stands for in the frame that called its source callable. */
export function framedFormalValues(name: Identifier, frames: CallFrame): readonly UntracedValue[] {
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isParameterDeclaration(variable)) return [];
  const frame = frameInto(frames, variable.parent);
  if (frame === undefined) return [];
  const helper = helperFormalValues(frame, variable);
  if (helper !== undefined) return helper;
  const actuals = formalArguments(variable.parent, { name, path: [], elements: false }, frame.call);
  return actuals.map((actual) => ({ value: actual.value, frames: frame.outer }));
}
