import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isCallExpression,
  isClassExpression,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { isAnswering, parametersOf } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { instanceMethods } from './held-class-methods.ts';
import { definedArgument, type MetadataSource } from './input-bindings.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { type CallFrame, frameInto } from './write-call-frames.ts';
import { declaringOf, type Keys } from './write-declarations.ts';
import { formalArguments } from './write-return-arguments.ts';
import { spreadElements } from './write-spread-elements.ts';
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
  const target = helperTarget(unwrapped(call.expression));
  if (target === undefined) return [];
  const given = helperArguments(call).fixed.map((argument) => unwrapped(argument));
  if (given.every((argument) => !isIdentifier(argument))) return [];
  const links: CollectionHelper[] = [];
  for (const fn of helperFunctions(target.value, target.keys)) {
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

/** A known freshly constructed holder selects the instance method and its ordinary own shadows. */
function helperFunctions(value: Expression, keys: Keys): readonly Node[] {
  if (keys.length === 1) {
    const holder = framedQuietSource(value, true);
    if (holder !== undefined && isNewExpression(holder)) {
      const methods = instanceMethods(holder);
      if (methods !== undefined) {
        const [key] = keys;
        return key === undefined ? [...methods.values()].flat() : (methods.get(key) ?? []);
      }
    }
  }
  return functionSources(value, keys, keys.length === 0 ? 'possible' : 'ordered').functions;
}

/** Each key in a local helper's holder path keeps its lexical constant selection. */
function helperTarget(
  callee: Expression,
): { readonly value: Expression; readonly keys: Keys } | undefined {
  const keys: (string | undefined)[] = [];
  let value = callee;
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    keys.push(frameMemberName(value));
    value = unwrapped(value.expression);
  }
  if (keys.length === 0 && !isIdentifier(value)) return undefined;
  return localHolder(value) ? { value, keys: keys.toReversed() } : undefined;
}

/** Exclude ambient native members before asking the source callable resolver. */
function localHolder(expression: Expression): boolean {
  let at = unwrapped(expression);
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at) || isNewExpression(at))
    at = unwrapped(at.expression);
  if (!isIdentifier(at)) return isObjectLiteralExpression(at) || isClassExpression(at);
  const declared = declaringOf(at);
  return declared?.own !== undefined || declared?.variable?.initializer !== undefined;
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
