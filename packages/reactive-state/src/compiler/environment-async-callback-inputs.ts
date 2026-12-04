import {
  type Expression,
  isCallExpression,
  isIdentifier,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';

const RESOLVE = new Set(['Promise.resolve']);
const LIMIT = 2048;

/** A synchronous iterable element is fulfilled before the fromAsync mapper receives it. */
export function environmentAsyncCallbackInputs(
  expression: Expression,
  awaited: boolean,
): readonly Expression[] | undefined {
  if (!awaited) return [expression];
  const pending = [expression];
  const seen = new Set<Node>();
  const found: Expression[] = [];
  while (pending.length > 0) {
    if (seen.size >= LIMIT) return undefined;
    const next = pending.pop();
    if (next === undefined) break;
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    found.push(value);
    const alias = isIdentifier(value) ? constantAlias(value) : undefined;
    if (alias !== undefined) pending.push(alias);
    const inputs = promiseInputs(value);
    if (inputs === undefined) return undefined;
    pending.push(...inputs);
  }
  return found;
}

/** Only a source-known native resolve supplies a value to the fulfillment walk. */
function promiseInputs(value: Expression): readonly Expression[] | undefined {
  if (!isCallExpression(value)) return [];
  const native = framedNativeArguments(value, RESOLVE);
  if (native === undefined || native.constructed) return [];
  if (native.args === undefined) return undefined;
  const prefix = framedArgumentPrefix(value, native.args, 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const input = prefix.values[0];
  return input === undefined ? [] : [input];
}

/** Whole immutable aliases retain their original initializer without unwrapping selected fields. */
function constantAlias(name: Expression): Expression | undefined {
  if (!isIdentifier(name)) return undefined;
  const selected = frameBindingOf(name);
  const binding = selected?.binding;
  if (
    binding === undefined ||
    selected === undefined ||
    selected.keys.length > 0 ||
    !isVariableDeclaration(binding) ||
    binding.initializer === undefined
  )
    return undefined;
  const statement = binding.parent.parent;
  return isVariableStatement(statement) && /^const\b/u.test(statement.declarationList.getText())
    ? binding.initializer
    : undefined;
}
