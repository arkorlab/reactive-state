import {
  type BindingElement,
  type Expression,
  type Identifier,
  isIdentifier,
  isParameterDeclaration,
  type Node,
  type ParameterDeclaration,
  isSignatureDeclaration,
} from 'typescript/ast';

import { eventParameterDataRead } from './event-parameter-data-reads.ts';
import { eventSourceCalls } from './event-parameter-inputs.ts';
import { frameBindingContainer, frameBindingOf, frameDeclarationOf } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedCallSource } from './framed-values.ts';
import { framedAssignedValues } from './framed-writes.ts';

/** Original fixed formal inputs supply possible Event containers, never a generic parameter environment. */

/** Destructuring reads its parent container before the final key, including nested written patterns. */
export function eventBindingInputs(element: BindingElement): readonly Expression[] {
  const selected = frameBindingContainer(element);
  return selected !== undefined && isParameterDeclaration(selected.binding)
    ? parameterInputs(selected.binding, selected.keys, element)
    : [];
}

/** Original binding inputs retain unresolved selected paths for a caller that can classify them. */
export function eventBindingSelections(
  element: BindingElement,
): ReturnType<typeof framedSelectedValues> {
  const selected = frameBindingContainer(element);
  return selected !== undefined && isParameterDeclaration(selected.binding)
    ? parameterSelections(selected.binding, selected.keys, element)
    : [];
}

/** A source-bound formal name retains its selected original actual, beside the old plain formal proof. */
export function eventBoundParameterInputs(name: Identifier): readonly Expression[] {
  const selected = frameBindingOf(name);
  if (
    selected === undefined ||
    !isParameterDeclaration(selected.binding) ||
    isIdentifier(selected.binding.name) ||
    framedAssignedValues(name).length > 0
  )
    return [];
  return parameterInputs(selected.binding, selected.keys, name);
}

/** A member root retains original actual containers while unrelated selected siblings stay separate. */
export function eventMemberParameterInputs(name: Identifier): readonly Expression[] {
  const selected = frameBindingOf(name);
  if (
    selected === undefined ||
    !isParameterDeclaration(selected.binding) ||
    framedAssignedValues(name).length > 0
  )
    return [];
  const inputs = parameterInputs(selected.binding, selected.keys, name);
  return inputs.filter((actual) => !eventParameterDataRead(name, actual));
}

/** The same proven source callable supplies only its own finite fixed argument position. */
function parameterInputs(
  parameter: ParameterDeclaration,
  keys: readonly string[],
  point: Node,
): readonly Expression[] {
  return parameterSelections(parameter, keys, point)
    .filter((selected) => selected.keys.length === 0)
    .map((selected) => selected.value);
}

/** Original call frames preserve unresolved member paths for caller-specific classification. */
function parameterSelections(
  parameter: ParameterDeclaration,
  keys: readonly string[],
  point: Node,
): ReturnType<typeof framedSelectedValues> {
  if (parameter.dotDotDotToken !== undefined) return [];
  const answers: ReturnType<typeof framedSelectedValues>[number][] = [];
  for (const call of eventSourceCalls(point.getSourceFile())) {
    const frame = framedCallSource(call, frameDeclarationOf);
    if (frame === undefined) continue;
    if (frame.fn !== parameter.parent || frame.given === null) continue;
    const runtime = runtimeParameters(frame.fn);
    const index = runtime.indexOf(parameter);
    if (index === -1) continue;
    const prefix = framedArgumentPrefix(call, frame.given, index + 1);
    if (prefix.unknown || prefix.alternatives !== undefined) continue;
    const actual = prefix.values[index];
    if (actual === undefined) continue;
    answers.push(...framedSelectedValues(actual, keys, call));
  }
  return answers;
}

/** Only the erased explicit this parameter is omitted from an original callable's runtime slots. */
function runtimeParameters(fn: Node): readonly ParameterDeclaration[] {
  if (!isSignatureDeclaration(fn)) return [];
  return fn.parameters.filter((each) => {
    const name = each.name;
    return !isIdentifier(name) || name.text !== 'this';
  });
}
