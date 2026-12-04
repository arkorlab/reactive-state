import {
  type CallExpression,
  type Expression,
  type Identifier,
  isIdentifier,
  isNewExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { frameBindingOf, type FrameBinding } from './framed-bindings.ts';
import { iteratorPrefixQuiet, iteratorQuietValues } from './framed-iterator-guards.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedOriginPrefix } from './framed-origin-prefix.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedValues } from './framed-writes.ts';

/** Native Set batch inputs add original source contents without interpreting arbitrary iterators. */
const SETS: ReadonlySet<string> = new Set(['Set']);

/** Precision requires the existing closed prefix; opaque prior work keeps every possible input. */
export function promiseSetInputs(
  call: CallExpression,
  input: Expression,
): { readonly values: readonly Expression[]; readonly precise: boolean } | undefined {
  let value = unwrapped(input);
  const bindings = new Set<FrameBinding>();
  while (isIdentifier(value)) {
    const next = constantSetInput(value, bindings);
    if (next === undefined) return undefined;
    value = next;
  }
  if (
    !isNewExpression(value) ||
    !framedNativeConstructor(value.expression, SETS) ||
    executionOwner(value) !== executionOwner(call)
  )
    return undefined;
  const args = framedArgumentPrefix(value, value.arguments ?? [], Infinity);
  if (args.unknown || args.alternatives !== undefined || !iteratorQuietValues(args.values.slice(1)))
    return undefined;
  const original = args.values[0];
  const entries = original === undefined ? [] : framedAppliedArguments(value, original);
  if (entries === undefined) return undefined;
  const prefix = framedArgumentPrefix(value, entries, Infinity);
  if (prefix.unknown || prefix.alternatives !== undefined) return undefined;
  return {
    values: prefix.values,
    precise:
      !argumentArrayExposed(input, bindings) &&
      iteratorQuietValues(prefix.values) &&
      framedOriginPrefix(value) &&
      iteratorPrefixQuiet(value, call),
  };
}

/** Only whole unchanged local constants retain their original construction expression. */
function constantSetInput(name: Identifier, bindings: Set<FrameBinding>): Expression | undefined {
  const selected = frameBindingOf(name);
  const binding = selected?.binding;
  if (
    binding === undefined ||
    selected?.keys.length !== 0 ||
    bindings.has(binding) ||
    framedAssignedValues(name).length > 0 ||
    !isVariableDeclaration(binding) ||
    !isIdentifier(binding.name) ||
    !isVariableDeclarationList(binding.parent) ||
    !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
    binding.initializer === undefined
  )
    return undefined;
  bindings.add(binding);
  return unwrapped(binding.initializer);
}
