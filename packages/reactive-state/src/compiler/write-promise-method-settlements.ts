import {
  type Expression,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { answersOf } from './kept-code.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';
import type { Callees } from './write-handed-formals.ts';
import { promiseHandlerFailures } from './write-promise-failures.ts';
import { type Origin, FRESH, UNKNOWN, alternative } from './write-promise-origins.ts';
import { asyncNonGenerator } from './write-traced-native-calls.ts';

export interface Settlement {
  readonly fulfilled?: Origin | undefined;
  readonly rejected?: Origin | undefined;
}
interface MethodRead {
  readonly fallback: Origin;
  readonly callees: Callees;
  readonly native: (answer: Expression) => Settlement | undefined;
  readonly origin: (fn: Answering, answer: Expression, awaited: boolean) => Origin;
}

/** A source method contributes the settlements of its returned value alongside the native receiver. */
export function ordinaryMethodSettlement(
  receivers: readonly Expression[],
  name: string,
  read: MethodRead,
): Settlement {
  let fulfilled: Origin | undefined;
  let rejected: Origin | undefined;
  const visited = new Set<Answering>();
  for (const receiver of receivers) {
    const targets = read.callees.functionsOf(receiver, [name]);
    if (targets.unread || targets.functions.length === 0) {
      fulfilled = alternative(fulfilled, read.fallback);
      rejected = UNKNOWN;
    }
    for (const fn of targets.functions) {
      if (!isAnswering(fn) || visited.has(fn)) continue;
      visited.add(fn);
      const state = methodResult(fn, read);
      fulfilled = alternative(fulfilled, state.fulfilled);
      rejected = alternative(rejected, state.rejected);
    }
  }
  return { fulfilled, rejected };
}

function methodResult(fn: Answering, read: MethodRead): Settlement {
  const failures = promiseHandlerFailures(fn);
  let fulfilled: Origin | undefined = failures.returnsUndefined ? FRESH : undefined;
  let rejected: Origin | undefined;
  if (asyncNonGenerator(fn)) {
    if (failures.precedingMayThrow) rejected = UNKNOWN;
    for (const reason of failures.reasons)
      rejected = alternative(rejected, read.origin(fn, reason, false));
  }
  if (failures.returnsValue) {
    for (const answer of answersOf(fn)) {
      const branches = getterReturnBranches(answer);
      if (branches === undefined) return { fulfilled: read.fallback, rejected: UNKNOWN };
      for (const branch of branches) {
        const state = returnedValue(fn, branch, read);
        fulfilled = alternative(fulfilled, state.fulfilled);
        rejected = alternative(rejected, state.rejected);
      }
    }
  }
  return { fulfilled, rejected };
}

function returnedValue(fn: Answering, value: Expression, read: MethodRead): Settlement {
  const at = constantOrigin(value) ?? unwrapped(value);
  const native = read.native(at);
  if (native !== undefined) return native;
  const origin = read.origin(fn, value, true);
  if (isObjectLiteralExpression(at) || isArrayLiteralExpression(at)) {
    const field = (member: Expression, awaited: boolean) => read.origin(fn, member, awaited);
    return { fulfilled: { ...origin, argument: value, field } };
  }
  return { fulfilled: origin, rejected: framedQuietData(at) ? undefined : UNKNOWN };
}
