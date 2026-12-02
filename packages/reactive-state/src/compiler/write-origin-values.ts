import {
  type FunctionDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  type Node,
} from 'typescript/ast';

import { bindingIdentifiers } from './scope.ts';
import { takenApart } from './write-binding-paths.ts';
import { assignedTo, type Given, type Variable } from './write-declarations.ts';

/** Initial and assigned values of a lexical binding, beside separately indexed retained members. */
export function declaredValues(
  declaration: Variable | FunctionDeclaration,
  name: string,
  declared: Node,
): readonly Given[] {
  if (isFunctionDeclaration(declaration)) return assignedTo(declaration);
  const initial: readonly Given[] =
    declaration.initializer === undefined ? [] : [{ keys: [], value: declaration.initializer }];
  const bound = isIdentifier(declared)
    ? declared
    : bindingIdentifiers(declaration.name).find((candidate) => candidate.text === name);
  return [
    ...(isIdentifier(declaration.name) ? initial : givenApart(declaration, name)),
    ...assignedTo(declaration, bound),
  ];
}

/** What `name`, of the pattern `declaration` takes apart, is given: of the keys it is taken by, and each default given along them. */
function givenApart(declaration: Variable, name: string): readonly Given[] {
  const { initializer } = declaration;
  const { defaults, keys } = takenApart(declaration.name, name);
  return [...(initializer === undefined ? [] : [{ keys, value: initializer }]), ...defaults];
}
