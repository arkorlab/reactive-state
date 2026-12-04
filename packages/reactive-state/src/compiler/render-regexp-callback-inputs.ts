import { type BindingElement, type Identifier, isParameterDeclaration } from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { environmentAsyncCallbackInputs } from './environment-async-callback-inputs.ts';
import { framedAsyncFactoryCallbackError } from './framed-array-callback-errors.ts';
import { frameBindingContainer, frameBindingOf } from './framed-bindings.ts';
import { framedParameterWrites } from './framed-parameter-writes.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';
import { bindingIdentifiers } from './scope.ts';

const LIMIT = 2048;
const NO_TYPES: ReadonlySet<string> = new Set();

/** Native array callback inputs retain their original source and selected member paths. */
export function regexpCallbackInputs(name: Identifier): readonly RegexpSelection[] | undefined {
  const binding = frameBindingOf(name)?.binding;
  if (
    binding !== undefined &&
    isParameterDeclaration(binding) &&
    isAnswering(binding.parent) &&
    framedParameterWrites(binding.parent, binding, name).definite !== undefined
  )
    return [];
  const found: RegexpSelection[] = [];
  const overflow = framedAsyncFactoryCallbackError(
    name,
    false,
    NO_TYPES,
    (value, _made, keys = [], awaited = false) => {
      const inputs = environmentAsyncCallbackInputs(value, awaited);
      if (inputs === undefined || found.length + inputs.length > LIMIT) return true;
      for (const input of inputs) found.push({ value: input, keys });
      return false;
    },
  );
  return overflow ? undefined : found;
}

/** An exhausted callback source search conservatively retains the capture input. */
export function regexpCallbackMatches(
  name: Identifier,
  test: (source: RegexpSelection) => boolean,
): boolean {
  const inputs = regexpCallbackInputs(name);
  return inputs === undefined || inputs.some((input) => test(input));
}

/** A capture binding keeps its original element before the entire selected subpattern. */
export function regexpCallbackBindingMatches(
  element: BindingElement,
  test: (source: RegexpSelection) => boolean,
): boolean {
  if (element.name === undefined) return false;
  const container = frameBindingContainer(element);
  if (container === undefined) return false;
  for (const name of bindingIdentifiers(element.name)) {
    const binding = frameBindingOf(name);
    if (binding?.binding !== container.binding) continue;
    const consumed = binding.keys.length - container.keys.length;
    if (consumed <= 0) continue;
    const inputs = regexpCallbackInputs(name);
    if (inputs === undefined) return true;
    if (
      inputs.some((input) => {
        return (
          input.keys.length >= consumed &&
          test({ value: input.value, keys: input.keys.slice(0, -consumed) })
        );
      })
    )
      return true;
  }
  return false;
}
