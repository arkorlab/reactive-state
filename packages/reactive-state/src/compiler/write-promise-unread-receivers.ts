import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isObjectLiteralExpression,
} from 'typescript/ast';

import { frameTypeOf } from './framed-bindings.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import type { Callees } from './write-handed-formals.ts';
import type { Source } from './write-origin-values.ts';
import type { Settlement } from './write-promise-method-settlements.ts';
import { type Origin, FRESH, UNKNOWN, alternative } from './write-promise-origins.ts';
import type { ReceiverBranch } from './write-promise-receivers.ts';
import type { Reached } from './write-recursive-answers.ts';

type OrdinaryRead = (
  call: CallExpression,
  source: Source,
) => { readonly sources: readonly Source[]; readonly reached: Reached };

interface OtherReceiver {
  /** The receiver is written as a union that admits a native Promise. */
  readonly mixed?: true;
  /** The receiver is a call whose callee no source can be found for. */
  readonly unread?: CallExpression;
}

/** An unresolved call beside a known Promise can itself return a native Promise. */
export function otherReceiver(receiver: ReceiverBranch, callees: Callees): OtherReceiver {
  const { value, type } = receiver;
  if (isObjectLiteralExpression(value) || framedQuietData(value)) return {};
  if (type === 'mixed') return { mixed: true };
  if (!isCallExpression(value)) return {};
  const resolved = callees.functionsOf(value.expression, []);
  return resolved.unread || resolved.functions.length === 0 ? { unread: value } : {};
}

export function ordinaryOrigin(
  call: CallExpression,
  source: Source,
  ordinary: OrdinaryRead,
): Origin {
  const answer = ordinary(call, source);
  return answer.reached === 'none'
    ? { ...FRESH, sources: answer.sources, argument: 'unknown' }
    : UNKNOWN;
}

/**
 * A call nobody can read may return a native Promise, so its handlers can supply the value read
 * here. Only fulfilment values are added, to what the call and its arguments hand on: a handler's
 * own failure is not read, as it would refuse every handler that calls something. A raw read of the
 * new promise keeps that alone, because whatever the call returns may have its own `then`. A
 * receiver declared with a type is left to that declaration, which has already named no Promise.
 * `run` follows the chain from the settlement of the unread calls.
 */
export function unreadContinuations(
  start: CallExpression,
  root: Expression,
  unread: readonly CallExpression[] | undefined,
  read: {
    readonly source: Source;
    readonly awaited: boolean;
    readonly ordinary: OrdinaryRead;
    readonly run: (state: Settlement) => Origin;
  },
): Origin | undefined {
  const { source, awaited, ordinary } = read;
  if (unread === undefined || unread.length === 0 || (!awaited && !source.deep)) return undefined;
  if (frameTypeOf(root) !== undefined) return undefined;
  let value: Origin | undefined;
  for (const call of unread)
    value = alternative(value, ordinaryOrigin(call, { ...source, awaited: true }, ordinary));
  const fulfilled = read.run({ fulfilled: value, rejected: value });
  return alternative(fulfilled, ordinaryOrigin(start, source, ordinary));
}
