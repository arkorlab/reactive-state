import {
  type Expression,
  type CallExpression,
  type Identifier,
  type ParameterDeclaration,
  isCallExpression,
  isAwaitExpression,
  isArrowFunction,
  isIdentifier,
  isParameterDeclaration,
  SyntaxKind,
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
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { definedArgument, metadataParameters, omittedArgument } from './input-bindings.ts';
import { answersOf } from './kept-code.ts';
import { nonCallableWritten } from './throw-collections.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';
import type { Callees } from './write-handed-formals.ts';
import { asyncMethodBindingFailure, promiseHandlerFailures } from './write-promise-failures.ts';
import { type Origin, FRESH, UNKNOWN, alternative } from './write-promise-origins.ts';
import { returnedParameterValues } from './write-promise-parameter-values.ts';
import {
  factoryArgumentsMayThrow,
  promiseReturnMayThrow,
  writtenThenable,
} from './write-promise-return-evaluation.ts';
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
  readonly catchesSync?: boolean;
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

const UNKNOWN_METHOD = { raw: UNKNOWN, fulfilled: UNKNOWN, rejected: UNKNOWN };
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
function guardedMethod(
  fn: Answering,
  receiver: Expression | undefined,
  read: MethodRead,
): MethodSettlement {
  if (ACTIVE_METHODS.has(fn)) {
    read.next?.add(read.call);
    return { raw: UNKNOWN, fulfilled: UNKNOWN, rejected: UNKNOWN };
  }
  ACTIVE_METHODS.add(fn);
  try {
    if (!isArrowFunction(fn) && fn.asteriskToken !== undefined) {
      if (read.next !== undefined) return {};
      // A generator binds its arguments before it returns the iterator, and throws if that fails.
      const binding =
        read.catchesSync === true ? asyncMethodBindingFailure(fn, read.call) : undefined;
      if (binding?.invalid === true) return { rejected: UNKNOWN };
      const reached = read.generator(fn);
      const contents =
        reached === 'own'
          ? read.opaque(receiver ?? read.call)
          : { formal: UNKNOWN, none: FRESH }[reached];
      const fulfilled = { ...contents, iterator: read.call, argument: read.call };
      return { raw: FRESH, fulfilled, rejected: binding?.unread === true ? UNKNOWN : undefined };
    }
    return methodResult(fn, { ...read, origin: invocationOrigin(receiver, read) });
  } finally {
    ACTIVE_METHODS.delete(fn);
  }
}

/** A returned receiver or positional formal belongs to this particular invocation. */
function invocationOrigin(
  receiver: Expression | undefined,
  read: MethodRead,
): MethodRead['origin'] {
  return (owner, answer, awaited) => {
    const bound = (value: Expression) => {
      const source = constantOrigin(value) ?? unwrapped(value);
      if (source.kind === SyntaxKind.ThisKeyword && !isArrowFunction(owner))
        return receiver === undefined ? FRESH : read.input(receiver, awaited);
      return boundOrigin(owner, value, read, awaited);
    };
    const pending = [answer];
    const seen = new Set<Expression>();
    let origin: Origin | undefined;
    for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
      if (seen.has(value)) continue;
      seen.add(value);
      const branches = valueBranches(value);
      if (branches === undefined) return UNKNOWN;
      if (branches !== null) {
        pending.push(...branches);
        // The arms of a named initializer carry neither its awaits nor the members written to it.
        if (namesBinding(value)) origin = alternative(origin, bound(value));
        continue;
      }
      const writes = formalValues(owner, value);
      if (writes.unknown) return UNKNOWN;
      if (writes.initial) origin = alternative(origin, bound(value));
      pending.push(...writes.values);
    }
    return origin ?? UNKNOWN;
  };
}

/** What a returned name stands for: its argument, and the values assigned to it in the method. */
function formalValues(
  owner: Answering,
  value: Expression,
): ReturnType<typeof returnedParameterValues> {
  const formal = methodReference(owner, awaitedOperand(value));
  return formal === undefined
    ? { initial: true, values: [], unknown: false }
    : returnedParameterValues(owner, formal.parameter, formal.name);
}

/** What a returned value names once its awaits are taken off: an `await` adopts the name's value. */
function awaitedOperand(value: Expression): Expression {
  let at = constantOrigin(value) ?? unwrapped(value);
  while (isAwaitExpression(at)) at = constantOrigin(at.expression) ?? unwrapped(at.expression);
  return at;
}

/**
 * The values a returned or assigned branch expression (`a ?? b`, `flag ? a : b`) may take, each of
 * which is read on its own; null for a plain value, undefined where the branches pass the bound.
 */
function valueBranches(value: Expression): readonly Expression[] | undefined | null {
  const operand = awaitedOperand(value);
  const branches = getterReturnBranches(operand);
  return branches?.length === 1 && branches[0] === operand ? null : branches;
}

/** Whether a returned value, once its awaits are taken off, is the name of a binding. */
function namesBinding(value: Expression): boolean {
  let at = unwrapped(value);
  while (isAwaitExpression(at)) at = unwrapped(at.expression);
  return isIdentifier(at);
}

function boundOrigin(
  owner: Answering,
  answer: Expression,
  read: MethodRead,
  awaited: boolean,
): Origin {
  const value = constantOrigin(answer) ?? unwrapped(answer);
  const withDefault = returnedDefault(owner, value, read, awaited);
  if (withDefault !== undefined) return withDefault;
  const args = returnedArguments(owner, value, { call: read.call, borrowed: false });
  let bound: Origin | undefined;
  for (const actual of args) {
    if (actual.path.length > 0 || actual.contained === true)
      return read.origin(owner, answer, awaited);
    bound = alternative(bound, read.input(actual.value, awaited));
  }
  return bound ?? read.origin(owner, answer, awaited);
}

function methodReference(fn: Answering, expression: Expression) {
  let formal: { parameter: ParameterDeclaration; name: Identifier } | undefined;
  let value = unwrapped(expression);
  const seen = new Set<Expression>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const declared = frameDeclarationOf(value);
    if (declared !== undefined && isParameterDeclaration(declared) && declared.parent === fn) {
      formal = { parameter: declared, name: value };
      break;
    }
    const initial = constantInitializer(value);
    if (initial === undefined) break;
    value = unwrapped(initial);
  }
  return formal;
}

/** Bind a returned formal through the initializers selected for this invocation. */
function returnedDefault(
  fn: Answering,
  value: Expression,
  read: MethodRead,
  awaited: boolean,
): Origin | undefined {
  let parameter = methodReference(fn, value)?.parameter;
  if (parameter?.initializer === undefined) return undefined;
  const parameters = metadataParameters(fn);
  const prefix = framedArgumentPrefix(read.call, read.call.arguments, parameters.length);
  const seen = new Set<typeof parameter>();
  let origin: Origin | undefined;
  while (!seen.has(parameter)) {
    seen.add(parameter);
    // A name a pattern binds selects a member of the actual or of the initializer, not the whole.
    if (!isIdentifier(parameter.name)) return UNKNOWN;
    const index = parameters.indexOf(parameter);
    if (index === -1 || (prefix.unknown && index >= (prefix.knownLength ?? prefix.values.length)))
      return UNKNOWN;
    const actual = prefix.values[index];
    const bindings = new Map();
    if (actual !== undefined && !omittedArgument(actual, bindings))
      origin = alternative(origin, read.input(actual, awaited));
    if (definedArgument(actual, bindings) || parameter.initializer === undefined)
      return origin ?? FRESH;
    const fallback: Expression = parameter.initializer;
    parameter = methodReference(fn, fallback)?.parameter;
    if (parameter === undefined) return alternative(origin, read.origin(fn, fallback, awaited));
  }
  return UNKNOWN;
}

function methodResult(fn: Answering, read: MethodRead): MethodSettlement {
  if (!asyncNonGenerator(fn) && read.catchesSync !== true) return initializedMethodResult(fn, read);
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
  if (asyncNonGenerator(fn) || read.catchesSync === true) {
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
    if ((asyncNonGenerator(fn) || read.catchesSync === true) && promiseReturnMayThrow([guard]))
      rejected = UNKNOWN;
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
  const at = awaitedOperand(value);
  const callback = returnedCallback(fn, at, read);
  if (callback !== undefined) return callback;
  const native = read.native(at);
  const asyncMethod = asyncNonGenerator(fn);
  if (native !== undefined)
    return (asyncMethod || read.catchesSync === true) && factoryArgumentsMayThrow(at)
      ? { ...native, rejected: UNKNOWN }
      : native;
  const raw = asyncMethod ? undefined : read.origin(fn, value, false);
  if (raw !== undefined && read.direct) return { raw, fulfilled: raw };
  if (!asyncMethod && read.next !== undefined) {
    read.next.add(typeof raw?.argument === 'object' ? raw.argument : at);
    return { raw };
  }
  return { ...adoptedMethodValue(fn, value, at, read), raw };
}

/** Calling a callback supplied to an ordinary method creates a new invocation frame. */
function returnedCallback(
  owner: Answering,
  value: Expression,
  read: MethodRead,
): MethodSettlement | undefined {
  if (!isCallExpression(value)) return undefined;
  const formal = methodReference(owner, value.expression);
  if (formal === undefined) return undefined;
  const selection = read.origin(owner, formal.name, false);
  const nested = callbackRead(owner, value, read);
  let raw: Origin | undefined;
  let fulfilled: Origin | undefined;
  let rejected: Origin | undefined =
    nested.catchesSync === true && promiseReturnMayThrow(value.arguments) ? UNKNOWN : undefined;
  const alternatives = selection.alternatives ?? [selection];
  for (const source of alternatives) {
    const targets = callbackTargets(source, read);
    if (targets === undefined) return UNKNOWN_METHOD;
    if (targets.length === 0) {
      if (nested.catchesSync === true) rejected = UNKNOWN;
      continue;
    }
    for (const target of targets) {
      const result = guardedMethod(target, undefined, nested);
      raw = alternative(raw, result.raw);
      fulfilled = alternative(fulfilled, result.fulfilled);
      rejected = alternative(rejected, result.rejected);
    }
  }
  return { raw: asyncNonGenerator(owner) ? undefined : raw, fulfilled, rejected };
}

/** A synchronous return inside an async owner is adopted before the following continuation. */
function callbackRead(owner: Answering, call: CallExpression, read: MethodRead): MethodRead {
  const asyncOwner = asyncNonGenerator(owner);
  return {
    ...read,
    call,
    next: asyncOwner ? undefined : read.next,
    direct: !asyncOwner && read.direct,
    catchesSync: asyncOwner || read.catchesSync === true,
    input: (argument, awaited) => read.origin(owner, argument, awaited),
  };
}

function callbackTargets(origin: Origin, read: MethodRead): readonly Answering[] | undefined {
  const value = origin.argument;
  if (value === 'unknown') return undefined;
  if (value === undefined || nonCallableWritten(value, constantOrigin)) return [];
  const targets = read.callees.functionsOf(value, []);
  if (targets.unread || targets.functions.length === 0 || !targets.functions.every(isAnswering))
    return undefined;
  return targets.functions;
}

/** Awaiting a literal preserves its selected members unless the literal can adopt another value. */
function adoptedMethodValue(
  fn: Answering,
  value: Expression,
  at: Expression,
  read: MethodRead,
): Settlement {
  const origin = read.origin(fn, value, true);
  const inputs = origin.alternatives ?? [origin];
  if (
    writtenThenable(at) ||
    inputs.some(
      ({ argument }) =>
        typeof argument === 'object' && argument !== at && writtenThenable(argument),
    )
  )
    return { fulfilled: UNKNOWN, rejected: UNKNOWN };
  if (isObjectLiteralExpression(at) || isArrayLiteralExpression(at)) {
    const field = (member: Expression, awaited: boolean) => read.origin(fn, member, awaited);
    return {
      fulfilled: { ...origin, argument: value, field },
      rejected:
        (asyncNonGenerator(fn) || read.catchesSync === true) && promiseReturnMayThrow([value])
          ? UNKNOWN
          : undefined,
    };
  }
  return { fulfilled: origin, rejected: framedQuietData(at) ? undefined : UNKNOWN };
}
