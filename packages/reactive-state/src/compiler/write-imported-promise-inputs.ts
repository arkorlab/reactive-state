import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** Imported Promise invocation candidates retain original input and conditional native target nodes. */

interface ImportedInput {
  readonly value: Expression;
  readonly source: Expression;
}

const RESOLVES: ReadonlySet<string> = new Set(['resolve']);
const APPLIES: ReadonlySet<string> = new Set(['Reflect.apply']);
const REFLECTION = { slots: 3 } as const;

/** Fixed native wrappers omit their receiver; program-native identity remains a separate condition. */
export function importedWrappedPromiseInput(
  call: CallExpression,
  names: ReadonlySet<string> = RESOLVES,
): ImportedInput | undefined {
  const reflected = nativePrefixArguments(call, APPLIES, REFLECTION.slots);
  const target = reflected?.[0];
  const applied = reflected?.[2];
  if (target !== undefined && applied !== undefined)
    return appliedInput(call, target, applied, names);
  const callee = unwrapped(call.expression);
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const method = frameMemberName(callee);
    if (method === 'call') {
      const value = prefix(call, call.arguments, 2)?.[1];
      return selectedInput(callee.expression, value, names);
    }
    if (method === 'apply')
      return appliedInput(call, callee.expression, prefix(call, call.arguments, 2)?.[1], names);
  }
  return boundInput(call, names);
}

/** Whole local bound-result aliases keep the captured first input before invocation arguments. */
function boundInput(call: CallExpression, names: ReadonlySet<string>): ImportedInput | undefined {
  const original = nativeCallableSource(call.expression).source;
  const bound = boundCallOf({ expression: original });
  if (bound === undefined) return undefined;
  const captured = prefix(bound.binding, bound.binding.arguments, 2);
  if (captured === undefined) return undefined;
  const value = captured[1] ?? prefix(call, call.arguments, 1)?.[0];
  return selectedInput(bound.source, value, names);
}

/** Applied tuples are read at the actual invocation; unresolved consumed positions add no candidate. */
function appliedInput(
  call: CallExpression,
  target: Expression,
  list: Expression | undefined,
  names: ReadonlySet<string>,
): ImportedInput | undefined {
  if (list === undefined) return undefined;
  const given = framedAppliedArguments(call, list);
  return given === undefined
    ? undefined
    : selectedInput(target, prefix(call, given, 1)?.[0], names);
}

/** The original selected imported method gates every added input origin in its own source reading. */
function selectedInput(
  target: Expression,
  value: Expression | undefined,
  names: ReadonlySet<string>,
): ImportedInput | undefined {
  if (value === undefined || isOmittedExpression(value)) return undefined;
  const source = nativeCallableSource(target).source;
  if (
    (!isPropertyAccessExpression(source) && !isElementAccessExpression(source)) ||
    !names.has(frameMemberName(source) ?? '') ||
    functionSources(source.expression).imports.length === 0
  )
    return undefined;
  return { value, source };
}

/** Only the finite consumed prefix establishes input position; ignored tails keep their own effects. */
function prefix(
  call: CallExpression,
  given: readonly Expression[],
  count: number,
): readonly Expression[] | undefined {
  const selected = framedArgumentPrefix(call, given, count);
  return selected.unknown || (selected.alternatives?.length ?? 0) > 0 ? undefined : selected.values;
}
