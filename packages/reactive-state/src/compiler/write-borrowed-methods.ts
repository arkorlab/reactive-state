import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { presentArrayLikeEntries, writtenArrayLike } from './environment-arraylike-inputs.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { sourceKeepsNativeBind } from './native-bind-sight.ts';
import { borrowedWrapper } from './write-borrowed-wrapper.ts';
import { type ConstructorInputs, writtenInputs } from './write-constructor-inputs.ts';
import { type CapturedInputs, capturedInputs, forwardedCall } from './write-forwarded-inputs.ts';
import { spreadElements } from './write-spread-elements.ts';

export interface BorrowedMethod<T> {
  readonly selected: readonly T[];
  readonly receiver: Expression | undefined;
  readonly inputs: ConstructorInputs;
}

interface BoundMethod<T> {
  readonly selected: readonly T[];
  readonly receiver: Expression | undefined;
  readonly captured: CapturedInputs;
}

interface MethodResolver<T> {
  readonly select: (target: Expression | undefined) => readonly T[];
  readonly cache: WeakMap<CallExpression, BoundMethod<T> | null>;
}

const WRAPPER = { call: 1, apply: 2, reflect: 3 } as const;
const ARRAY_LIKE_LIMIT = 64;

/** Normalize native wrappers after the caller selects the source method body. */
export function borrowedMethodReader<T>(
  select: MethodResolver<T>['select'],
): (call: CallExpression, target: Expression) => BorrowedMethod<T> | undefined {
  const resolver: MethodResolver<T> = { select, cache: new WeakMap() };
  return (call, target) => {
    const bound = boundMethod(target, resolver);
    return bound === undefined
      ? borrowedMethod(call, target, resolver)
      : applyBound(bound, writtenInputs(call));
  };
}

function borrowedMethod<T>(
  call: CallExpression,
  target: Expression,
  resolver: MethodResolver<T>,
): BorrowedMethod<T> | undefined {
  if (globalPathOf(target)?.join('.') === 'Reflect.apply') return reflectedMethod(call, resolver);
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return undefined;
  const name = frameMemberName(target);
  if (name !== 'call' && name !== 'apply') return undefined;
  const wrapper = borrowedWrapper(target.expression, name, target);
  if (wrapper === undefined) return undefined;
  if (wrapper === 'reflect') return reflectedMethod(call, resolver);
  const supplied = wrapperArguments(call, WRAPPER[wrapper]);
  if (supplied === undefined) return undefined;
  const [receiver, list] = supplied;
  const inputs = (): ConstructorInputs =>
    wrapper === 'call' ? borrowedCallInputs(call) : appliedInputs(call, list);
  return borrowedFrom(target.expression, receiver, inputs, resolver);
}

function reflectedMethod<T>(
  call: CallExpression,
  resolver: MethodResolver<T>,
): BorrowedMethod<T> | undefined {
  const [source, receiver, list] = wrapperArguments(call, WRAPPER.reflect) ?? [];
  if (source === undefined || list === undefined) return undefined;
  const value = constantOrigin(list) ?? unwrapped(list);
  if (
    isVoidExpression(value) ||
    value.kind === SyntaxKind.BigIntLiteral ||
    framedQuietPrimitive(value)
  )
    return undefined;
  return borrowedFrom(source, receiver, () => appliedInputs(call, list), resolver);
}

/** Only source-known callables need their wrapper's potentially exposed argument list read. */
function borrowedFrom<T>(
  source: Expression,
  receiver: Expression | undefined,
  inputs: () => ConstructorInputs,
  resolver: MethodResolver<T>,
): BorrowedMethod<T> | undefined {
  const bound = boundMethod(source, resolver);
  if (bound !== undefined) return applyBound(bound, inputs());
  const selected = resolver.select(constantOrigin(source));
  return selected.length === 0 ? undefined : { selected, receiver, inputs: inputs() };
}

function boundMethod<T>(
  source: Expression,
  resolver: MethodResolver<T>,
): BoundMethod<T> | undefined {
  const binding = constantOrigin(source);
  if (binding === undefined || !isCallExpression(binding)) return undefined;
  const known = resolver.cache.get(binding);
  if (known !== undefined) return known ?? undefined;
  const resolved = boundSource(binding, resolver.select);
  resolver.cache.set(binding, resolved ?? null);
  return resolved;
}

/** A bound method's first receiver survives and each binder contributes its own captured arguments. */
function boundSource<T>(
  binding: CallExpression,
  select: MethodResolver<T>['select'],
): BoundMethod<T> | undefined {
  const seen = new Set<CallExpression>();
  let target: Expression = binding;
  while (isCallExpression(target)) {
    const next = boundCallOf({ expression: target });
    if (next === undefined || seen.has(next.binding)) return undefined;
    seen.add(next.binding);
    const resolved = constantOrigin(next.source);
    if (resolved === undefined) return undefined;
    target = resolved;
  }
  const selected = select(target);
  if (selected.length === 0 || !sourceKeepsNativeBind(binding)) return undefined;
  const ordered = [...seen].toReversed();
  const [first] = ordered;
  if (first === undefined) return undefined;
  return {
    selected,
    receiver: wrapperArguments(first, WRAPPER.call)?.[0],
    captured: capturedInputs(ordered),
  };
}

function applyBound<T>(
  { selected, receiver, captured: { fixed, possible, uncertain } }: BoundMethod<T>,
  { site, given, unknownFrom, supplied, unresolved }: ConstructorInputs,
): BorrowedMethod<T> {
  const argumentsGiven = uncertain ? fixed : [...fixed, ...given];
  let inputs: ConstructorInputs = { site, given: argumentsGiven };
  if (uncertain || unknownFrom !== undefined) {
    const firstUnread = fixed.length + (uncertain ? 0 : (unknownFrom ?? 0));
    const present = given.filter((value) => value !== undefined);
    if (unresolved === undefined) {
      inputs = {
        ...inputs,
        unknownFrom: firstUnread,
        supplied: [...fixed, ...possible, ...(supplied ?? present)],
      };
    } else {
      const values = uncertain
        ? [...possible, ...present, ...unresolved.values]
        : unresolved.values;
      inputs = { ...inputs, unknownFrom: firstUnread, unresolved: { ...unresolved, values } };
    }
  }
  return { selected, receiver, inputs };
}

function wrapperArguments(call: CallExpression, limit: number): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, call.arguments, limit);
  const fixed = prefix.knownLength ?? prefix.values.length;
  if (fixed < limit && (prefix.unknown || prefix.alternatives !== undefined)) return undefined;
  return prefix.values.slice(0, fixed);
}

function borrowedCallInputs(call: CallExpression): ConstructorInputs {
  const { args, possible } = forwardedCall(call);
  const inputs = writtenInputs(call, args);
  if (possible === undefined) return inputs;
  return {
    ...inputs,
    unknownFrom: inputs.unknownFrom ?? inputs.given.length,
    supplied: [...args, ...possible],
  };
}

function appliedInputs(call: CallExpression, list: Expression | undefined): ConstructorInputs {
  if (list === undefined) return writtenInputs(call, []);
  const value = unwrapped(list);
  if (
    value.kind === SyntaxKind.NullKeyword ||
    isVoidExpression(value) ||
    globalPathOf(value)?.join('.') === 'undefined'
  )
    return writtenInputs(call, []);
  const given = framedAppliedArguments(call, list);
  if (given !== undefined) return writtenInputs(call, given);
  const arrayLike = isObjectLiteralExpression(value) ? writtenArrayLike(value) : undefined;
  if (arrayLike === undefined) {
    return {
      site: call,
      given: [],
      unknownFrom: 0,
      unresolved: { values: spreadElements(list), carriers: [list] },
    };
  }
  const length = Math.min(arrayLike.length, ARRAY_LIKE_LIMIT);
  const fixed = Array.from({ length }, (_, index) => arrayLike.fields.get(String(index)));
  if (length === arrayLike.length) return { site: call, given: fixed };
  const values = presentArrayLikeEntries(arrayLike, length).map(([, entry]) => entry);
  return {
    site: call,
    given: fixed,
    unknownFrom: length,
    unresolved: { values, carriers: [] },
  };
}
