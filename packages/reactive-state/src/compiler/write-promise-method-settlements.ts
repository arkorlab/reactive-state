import {
  type Expression,
  type CallExpression,
  isCallExpression,
  isNewExpression,
  isSpreadAssignment,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { keyOf } from './class-member-entries.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { answersOf } from './kept-code.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';
import type { Callees } from './write-handed-formals.ts';
import { asyncMethodBindingFailure, promiseHandlerFailures } from './write-promise-failures.ts';
import { type Origin, FRESH, UNKNOWN, alternative } from './write-promise-origins.ts';
import { promiseReturnMayThrow } from './write-promise-return-evaluation.ts';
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
  readonly next: Set<Expression> | undefined;
  readonly fallback: () => Origin;
  readonly opaque: (receiver: Expression) => Origin;
  readonly callees: Callees;
  readonly native: (answer: Expression) => Settlement | undefined;
  readonly origin: (fn: Answering, answer: Expression, awaited: boolean) => Origin;
}

/** A source method contributes the settlements of its returned value alongside the native receiver. */
export function ordinaryMethodSettlement(
  receivers: readonly Expression[],
  name: string,
  read: MethodRead,
): MethodSettlement {
  let fulfilled: Origin | undefined;
  let rejected: Origin | undefined;
  let raw: Origin | undefined;
  const visited = new Set<Answering>();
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
      if (!isAnswering(fn) || visited.has(fn)) continue;
      visited.add(fn);
      const state = methodResult(fn, read);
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
    for (const reason of failures.reasons)
      rejected = alternative(rejected, read.origin(fn, reason, false));
  }
  if (failures.returnsValue) {
    for (const answer of answersOf(fn)) {
      const branches = getterReturnBranches(answer);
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
  if (native !== undefined) {
    const args = isCallExpression(at) || isNewExpression(at) ? at.arguments : undefined;
    return asyncMethod && args !== undefined && promiseReturnMayThrow(args)
      ? { ...native, rejected: UNKNOWN }
      : native;
  }
  const raw = asyncMethod ? undefined : read.origin(fn, value, false);
  if (!asyncMethod && read.next !== undefined) {
    read.next.add(at);
    return { raw };
  }
  const origin = read.origin(fn, value, true);
  if (isObjectLiteralExpression(at) || isArrayLiteralExpression(at)) {
    const field = (member: Expression, awaited: boolean) => read.origin(fn, member, awaited);
    return {
      raw,
      fulfilled: { ...origin, argument: value, field },
      rejected: asyncMethod && promiseReturnMayThrow([value]) ? UNKNOWN : undefined,
    };
  }
  return { raw, fulfilled: origin, rejected: framedQuietData(at) ? undefined : UNKNOWN };
}
