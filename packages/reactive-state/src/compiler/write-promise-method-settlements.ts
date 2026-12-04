import {
  type Expression,
  type CallExpression,
  isCallExpression,
  isArrowFunction,
  isIdentifier,
  isParameterDeclaration,
  isPropertyAssignment,
  SyntaxKind,
  isNewExpression,
  isSpreadAssignment,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { keyOf } from './class-member-entries.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { definedArgument, metadataParameters, omittedArgument } from './input-bindings.ts';
import { answersOf } from './kept-code.ts';
import { nonCallableWritten } from './throw-collections.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';
import type { Callees } from './write-handed-formals.ts';
import { asyncMethodBindingFailure, promiseHandlerFailures } from './write-promise-failures.ts';
import { type Origin, FRESH, UNKNOWN, alternative } from './write-promise-origins.ts';
import { promiseReturnMayThrow } from './write-promise-return-evaluation.ts';
import { returnedArguments } from './write-return-arguments.ts';
import { asyncNonGenerator } from './write-traced-native-calls.ts';

export interface Settlement {
  readonly fulfilled?: Origin | undefined;
  readonly rejected?: Origin | undefined;
}
interface MethodSettlement extends Settlement {
  readonly raw?: Origin | undefined;
}
interface MethodRead {
  readonly call: CallExpression;
  readonly input: (value: Expression, awaited: boolean) => Origin;
  readonly generator: (fn: Answering) => 'own' | 'formal' | 'none';
  readonly direct: boolean;
  readonly next: Set<Expression> | undefined;
  readonly fallback: () => Origin;
  readonly opaque: (receiver: Expression) => Origin;
  readonly callees: Callees;
  readonly native: (answer: Expression) => Settlement | undefined;
  readonly origin: (fn: Answering, answer: Expression, awaited: boolean) => Origin;
}

const ACTIVE_METHODS = new WeakSet<Answering>();

/** A source method contributes the settlements of its returned value alongside the native receiver. */
export function ordinaryMethodSettlement(
  receivers: readonly Expression[],
  name: string,
  read: MethodRead,
): MethodSettlement {
  let fulfilled: Origin | undefined;
  let rejected: Origin | undefined;
  let raw: Origin | undefined;
  for (const receiver of receivers) {
    const targets = read.callees.functionsOf(receiver, [name]);
    if (targets.functions.length === 0 && missingMethod(receiver, name, read)) continue;
    if (targets.unread || targets.functions.length === 0) {
      read.next?.add(read.call);
      const exposed = read.opaque(receiver);
      raw = alternative(raw, exposed);
      fulfilled = alternative(fulfilled, exposed);
      rejected = UNKNOWN;
    }
    for (const fn of targets.functions) {
      if (!isAnswering(fn)) continue;
      const state = guardedMethod(fn, receiver, read);
      raw = alternative(raw, state.raw);
      fulfilled = alternative(fulfilled, state.fulfilled);
      rejected = alternative(rejected, state.rejected);
    }
  }
  return { fulfilled, rejected, raw };
}

function missingMethod(receiver: Expression, name: string, read: MethodRead): boolean {
  return (
    isObjectLiteralExpression(receiver) &&
    !read.callees.nativeOpen('Object') &&
    receiver.properties.every((property) => {
      if (isSpreadAssignment(property)) return false;
      const key = keyOf(property.name);
      return key !== undefined && key !== name && key !== '__proto__';
    })
  );
}

/** Reentrant reads of an ordinary method may depend on the active invocation. */
function guardedMethod(fn: Answering, receiver: Expression, read: MethodRead): MethodSettlement {
  if (ACTIVE_METHODS.has(fn)) {
    read.next?.add(read.call);
    return { raw: UNKNOWN, fulfilled: UNKNOWN, rejected: UNKNOWN };
  }
  ACTIVE_METHODS.add(fn);
  try {
    if (!isArrowFunction(fn) && fn.asteriskToken !== undefined) {
      if (read.next !== undefined) return {};
      const reached = read.generator(fn);
      const contents =
        reached === 'own' ? read.opaque(receiver) : { formal: UNKNOWN, none: FRESH }[reached];
      return { raw: FRESH, fulfilled: { ...contents, iterator: read.call, argument: read.call } };
    }
    return methodResult(fn, { ...read, origin: invocationOrigin(receiver, read) });
  } finally {
    ACTIVE_METHODS.delete(fn);
  }
}

/** A returned receiver or positional formal belongs to this particular invocation. */
function invocationOrigin(receiver: Expression, read: MethodRead): MethodRead['origin'] {
  return (owner: Answering, answer: Expression, awaited: boolean) => {
    const value = constantOrigin(answer) ?? unwrapped(answer);
    if (value.kind === SyntaxKind.ThisKeyword && !isArrowFunction(owner))
      return read.input(receiver, awaited);
    const withDefault = returnedDefault(owner, value, read, awaited);
    if (withDefault !== undefined) return withDefault;
    const args = returnedArguments(owner, value, { call: read.call, borrowed: false });
    let bound: Origin | undefined;
    for (const actual of args) {
      if (actual.path.length > 0 || actual.contained === true)
        return read.origin(owner, answer, awaited);
      bound = alternative(bound, read.input(actual.value, awaited));
    }
    if (bound !== undefined) return bound;
    return read.origin(owner, answer, awaited);
  };
}

/** Bind a returned formal through the initializers selected for this invocation. */
function returnedDefault(
  fn: Answering,
  value: Expression,
  read: MethodRead,
  awaited: boolean,
): Origin | undefined {
  const parameterOf = (expression: Expression) => {
    const name = constantOrigin(expression) ?? unwrapped(expression);
    const declared = isIdentifier(name) ? frameDeclarationOf(name) : undefined;
    return declared !== undefined && isParameterDeclaration(declared) && declared.parent === fn
      ? declared
      : undefined;
  };
  let parameter = parameterOf(value);
  if (parameter?.initializer === undefined) return undefined;
  const parameters = metadataParameters(fn);
  const prefix = framedArgumentPrefix(read.call, read.call.arguments, parameters.length);
  const seen = new Set<typeof parameter>();
  let origin: Origin | undefined;
  while (!seen.has(parameter)) {
    seen.add(parameter);
    const index = parameters.indexOf(parameter);
    if (index === -1 || (prefix.unknown && index >= (prefix.knownLength ?? prefix.values.length)))
      return UNKNOWN;
    const actual = prefix.values[index];
    const bindings = new Map();
    if (actual !== undefined && !omittedArgument(actual, bindings))
      origin = alternative(origin, read.input(actual, awaited));
    if (definedArgument(actual, bindings) || parameter.initializer === undefined)
      return origin ?? FRESH;
    const fallback = parameter.initializer;
    parameter = parameterOf(fallback);
    if (parameter === undefined) return alternative(origin, read.origin(fn, fallback, awaited));
  }
  return UNKNOWN;
}

function methodResult(fn: Answering, read: MethodRead): MethodSettlement {
  if (!asyncNonGenerator(fn)) return initializedMethodResult(fn, read);
  const binding = asyncMethodBindingFailure(fn, read.call);
  if (binding.invalid) return { rejected: UNKNOWN };
  const state = initializedMethodResult(fn, read);
  return binding.unread ? { ...state, rejected: alternative(state.rejected, UNKNOWN) } : state;
}

/** The method body runs only after its arguments have been bound successfully. */
function initializedMethodResult(fn: Answering, read: MethodRead): MethodSettlement {
  const failures = promiseHandlerFailures(fn);
  let fulfilled: Origin | undefined = failures.returnsUndefined ? FRESH : undefined;
  let rejected: Origin | undefined;
  let raw: Origin | undefined;
  if (asyncNonGenerator(fn)) {
    if (failures.precedingMayThrow) rejected = UNKNOWN;
    for (const reason of failures.reasons) {
      const rawReason = read.origin(fn, reason, false);
      const adopted =
        read.native(constantOrigin(reason) ?? unwrapped(reason))?.fulfilled ??
        read.origin(fn, reason, true);
      rejected = alternative(rejected, { ...rawReason, adopted });
    }
  }
  const guardFailure = (guard: Expression) => {
    if (asyncNonGenerator(fn) && promiseReturnMayThrow([guard])) rejected = UNKNOWN;
  };
  if (failures.returnsValue) {
    for (const answer of answersOf(fn)) {
      const branches = getterReturnBranches(answer, guardFailure);
      if (branches === undefined) {
        read.next?.add(read.call);
        const fallback = read.fallback();
        return { raw: fallback, fulfilled: fallback, rejected: UNKNOWN };
      }
      for (const branch of branches) {
        const state = returnedValue(fn, branch, read);
        raw = alternative(raw, state.raw);
        fulfilled = alternative(fulfilled, state.fulfilled);
        rejected = alternative(rejected, state.rejected);
      }
    }
  }
  return { fulfilled, rejected, raw };
}

function returnedValue(fn: Answering, value: Expression, read: MethodRead): MethodSettlement {
  const at = constantOrigin(value) ?? unwrapped(value);
  const native = read.native(at);
  const asyncMethod = asyncNonGenerator(fn);
  if (native !== undefined)
    return asyncMethod && factoryArgumentsMayThrow(at) ? { ...native, rejected: UNKNOWN } : native;
  const raw = asyncMethod ? undefined : read.origin(fn, value, false);
  if (raw !== undefined && read.direct) return { raw, fulfilled: raw };
  if (!asyncMethod && read.next !== undefined) {
    read.next.add(typeof raw?.argument === 'object' ? raw.argument : at);
    return { raw };
  }
  return { ...adoptedMethodValue(fn, value, at, read), raw };
}

/** Awaiting a literal preserves its selected members unless the literal can adopt another value. */
function adoptedMethodValue(
  fn: Answering,
  value: Expression,
  at: Expression,
  read: MethodRead,
): Settlement {
  if (writtenThenable(at)) return { fulfilled: UNKNOWN, rejected: UNKNOWN };
  const origin = read.origin(fn, value, true);
  if (isObjectLiteralExpression(at) || isArrayLiteralExpression(at)) {
    const field = (member: Expression, awaited: boolean) => read.origin(fn, member, awaited);
    return {
      fulfilled: { ...origin, argument: value, field },
      rejected: asyncNonGenerator(fn) && promiseReturnMayThrow([value]) ? UNKNOWN : undefined,
    };
  }
  return { fulfilled: origin, rejected: framedQuietData(at) ? undefined : UNKNOWN };
}

/** Native factory arguments are evaluated before an async method can return its Promise. */
function factoryArgumentsMayThrow(value: Expression): boolean {
  if (!isCallExpression(value) && !isNewExpression(value)) return false;
  return value.arguments !== undefined && promiseReturnMayThrow(value.arguments);
}

/** A written callable then can settle its enclosing await with either channel. */
function writtenThenable(value: Expression): boolean {
  if (!isObjectLiteralExpression(value)) return false;
  const pending = [...value.properties];
  const seen = new Set<Expression>();
  for (let property = pending.pop(); property !== undefined; property = pending.pop()) {
    if (isSpreadAssignment(property)) {
      const source = constantOrigin(property.expression) ?? unwrapped(property.expression);
      if (!isObjectLiteralExpression(source)) return !framedQuietData(source);
      if (!seen.has(source)) {
        seen.add(source);
        pending.push(...source.properties);
      }
      continue;
    }
    const key = keyOf(property.name);
    if (key === undefined) return true;
    if (key === 'then')
      return (
        !isPropertyAssignment(property) || !nonCallableWritten(property.initializer, constantOrigin)
      );
  }
  return false;
}
