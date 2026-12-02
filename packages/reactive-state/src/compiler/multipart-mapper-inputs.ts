import {
  type CallExpression,
  type Expression,
  type Node,
  isElementAccessExpression,
  isExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { arrayProjectedViews } from './framed-array-projections.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedMembers } from './framed-forwarded-selections.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { receiverSources } from './receiver-sources.ts';
import { callableAnswers } from './write-call-returns.ts';
import { returnedArguments } from './write-return-arguments.ts';

const LIMIT = 2048;
interface Mapper {
  readonly receiver: Expression;
  readonly callback: Expression;
  readonly method: 'map' | 'flatMap';
}
interface Work {
  readonly fn: Node;
  readonly entry: Expression;
  readonly answer: Expression;
}

/** Source-written mapper results retain their original input-member selection. */
export function multipartMapperInputs(call: CallExpression): readonly Expression[] | undefined {
  const mapper = mapperFrame(call);
  if (mapper === undefined || arrayProjectedViews(call, undefined, () => false) === undefined)
    return [];
  const pending = mapperWork(call, mapper);
  if (pending === undefined) return undefined;
  const found: Expression[] = [];
  let examined = 0;
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const values =
      mapper.method === 'flatMap'
        ? framedSelectedMembers(item.answer, [], call).map((selected) => selected.value)
        : [item.answer];
    for (const value of values) {
      examined += 1;
      if (examined > LIMIT || !appendOrigins(call, item, value, found)) return undefined;
    }
  }
  return found;
}

/** Bound the source-written mapper and input cross product before projection. */
function mapperWork(call: CallExpression, mapper: Mapper): Work[] | undefined {
  const entries = framedSelectedMembers(mapper.receiver, [], call).filter(
    (entry) => entry.keys.length === 0,
  );
  const pending: Work[] = [];
  for (const fn of functionSources(mapper.callback).functions) {
    const answers = callableAnswers(fn, true);
    for (const entry of entries) {
      for (const answer of answers) {
        pending.push({ fn, entry: entry.value, answer });
        if (pending.length > LIMIT) return undefined;
      }
    }
  }
  return pending;
}

/** Direct and borrowed source-known map frames select the first callback argument. */
function mapperFrame(call: CallExpression): Mapper | undefined {
  const borrowed = borrowedTextCall(call);
  const method = borrowed?.path.at(-1);
  if (
    borrowed?.path.slice(0, -1).join('.') === 'Array.prototype' &&
    (method === 'map' || method === 'flatMap')
  ) {
    const args =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    const callback = args === undefined ? undefined : framedArgumentPrefix(call, args, 1).values[0];
    return callback === undefined ? undefined : { receiver: borrowed.receiver, callback, method };
  }
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const name = frameMemberName(member);
  if (name !== 'map' && name !== 'flatMap') return undefined;
  if (sourceArrayFunction(member)) return undefined;
  const callback = framedArgumentPrefix(call, call.arguments, 1).values[0];
  return callback === undefined
    ? undefined
    : { receiver: member.expression, callback, method: name };
}

/** A selected formal member keeps the original actual value, bounded as it is projected. */
function appendOrigins(
  call: CallExpression,
  item: Work,
  value: Expression,
  found: Expression[],
): boolean {
  const selections = returnedArguments(item.fn, value, {
    call,
    borrowed: false,
    given: [item.entry],
  });
  for (const each of selections) {
    if (each.path.length === 0) found.push(each.value);
    else found.push(...receiverSources(each.value, each.path).filter(isExpression));
    if (found.length > LIMIT) return false;
  }
  return true;
}
