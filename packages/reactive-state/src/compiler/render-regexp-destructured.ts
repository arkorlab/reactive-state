import {
  type BindingName,
  type Identifier,
  isBindingElement,
  isIdentifier,
  isVariableDeclaration,
} from 'typescript/ast';

import { frameBindingOf } from './framed-bindings.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';
import { bindingIdentifiers } from './scope.ts';
import { takenApart } from './write-binding-paths.ts';

/**
 * Whether `name` of the pattern `binding` is a rest, or within one: a copy of what it is taken
 * from, which is none of it — a native constructor's statics are not copied by `{ ...copy }`.
 */
function copiedBy(binding: BindingName, name: string): boolean {
  let element = bindingIdentifiers(binding).find((bound) => bound.text === name)?.parent;
  while (element !== undefined && isBindingElement(element)) {
    if (element.dotDotDotToken !== undefined) return true;
    element = element.parent.parent;
  }
  return false;
}

/** Destructured variables retain their original selected initializer and default values. */
export function regexpDestructuredSources(name: Identifier): readonly RegexpSelection[] {
  const selected = frameBindingOf(name);
  if (
    selected === undefined ||
    !isVariableDeclaration(selected.binding) ||
    isIdentifier(selected.binding.name) ||
    copiedBy(selected.binding.name, name.text)
  )
    return [];
  const { keys, defaults } = takenApart(selected.binding.name, name.text);
  const initial = selected.binding.initializer;
  return initial === undefined ? [...defaults] : [{ value: initial, keys }, ...defaults];
}
