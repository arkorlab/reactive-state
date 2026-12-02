import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantInitializer } from './framed-sources.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { thenableSettlementInputs, writtenSources } from './write-thenable-settlements.ts';

const MAX_CHAIN = 2048;
const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);

/**
 * What a native Promise construction may reject with: its source-known executor's `reject` inputs,
 * read through whole constant aliases and finite `then` or `catch` steps with no callable rejection
 * handler, and at every other receiver as an awaited receiver's settlements are read; the steps a
 * `let` binding, an assignment, a member or a conditional branch holds, and the value a native
 * `Promise.resolve` adopts, are followed alike. A candidate only adds an origin, so no exposure or
 * native chain proof gates it.
 */
export function constructedRejections(expression: Expression): readonly Expression[] {
  const found = new Set<Expression>();
  const seen = new Set<Node>();
  const pending = [expression];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const source = constantSource(next);
    if (seen.has(source)) continue;
    if (seen.size >= MAX_CHAIN) break;
    seen.add(source);
    const receiver = isCallExpression(source) ? forwardingReceiver(source) : undefined;
    if (receiver !== undefined) {
      pending.push(receiver);
      continue;
    }
    for (const rejected of thenableSettlementInputs(source).rejected) found.add(rejected);
    const adopted = isCallExpression(source)
      ? nativePrefixArguments(source, RESOLVES, 1)?.[0]
      : undefined;
    if (adopted !== undefined) pending.push(adopted);
    pending.push(...writtenSources(source));
  }
  return [...found];
}

/** An expression followed through whole constant aliases to its original initializer. */
function constantSource(expression: Expression): Expression {
  const seen = new Set<Node>();
  let value = unwrapped(expression);
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const initializer = constantInitializer(value);
    if (initializer === undefined) break;
    value = unwrapped(initializer);
  }
  return value;
}

/** The receiver whose rejection a `then` or `catch` with no callable rejection handler passes on. */
function forwardingReceiver(call: CallExpression): Expression | undefined {
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  const name = frameMemberName(method);
  if (name !== 'then' && name !== 'catch') return undefined;
  const index = name === 'then' ? 1 : 0;
  const prefix = framedArgumentPrefix(call, call.arguments, index + 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const handler = prefix.values[index];
  return handler === undefined || framedQuietPrimitive(handler) ? method.expression : undefined;
}
