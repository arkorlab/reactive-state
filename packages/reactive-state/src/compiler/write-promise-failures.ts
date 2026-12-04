import {
  type Expression,
  type Node,
  type Statement,
  isBlock,
  isIfStatement,
  isReturnStatement,
  isStatement,
  isThrowStatement,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { accessorStatements } from './array-accessor-completion.ts';
import { accessorExecutionChildren, accessorTargetMayThrow } from './array-accessor-control.ts';
import { framedQuietData } from './framed-native-evaluation.ts';

interface Failures {
  readonly reasons: readonly Expression[];
  readonly unread: boolean;
  readonly mayReturn: boolean;
}
const FAILURES = new WeakMap<Answering, Failures>();

/** Written throws retain their expressions; other potentially throwing work has an unread reason. */
export function promiseHandlerFailures(fn: Answering): Failures {
  const cached = FAILURES.get(fn);
  if (cached !== undefined) return cached;
  const result = handlerFailures(fn);
  FAILURES.set(fn, result);
  return result;
}

function handlerFailures({ body }: Answering): Failures {
  if (body === undefined || !isBlock(body))
    return { reasons: [], unread: body === undefined || !framedQuietData(body), mayReturn: true };
  const reasons: Expression[] = [];
  const pending: Statement[] = [];
  let unread = false;
  const visit = (child: Node): void => {
    if (isStatement(child)) pending.push(child);
  };
  const completion = accessorStatements(body.statements, false, visit);
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isBlock(each)) accessorStatements(each.statements, false, visit);
    else if (isThrowStatement(each)) reasons.push(each.expression);
    else if (isIfStatement(each)) {
      accessorExecutionChildren(each, visit);
      unread ||= accessorTargetMayThrow(each.expression);
    } else if (isReturnStatement(each)) {
      unread ||= each.expression !== undefined && !framedQuietData(each.expression);
    } else unread ||= accessorStatements([each], true).throws;
  }
  return { reasons, unread, mayReturn: completion.normal || completion.returns };
}
