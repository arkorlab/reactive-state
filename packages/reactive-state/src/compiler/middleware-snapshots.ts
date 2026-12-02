import {
  type Expression,
  type Identifier,
  isIdentifier,
  isParameterDeclaration,
  isVariableDeclaration,
  type SyntaxKind,
} from 'typescript/ast';

import { globalPathOf } from './code-globals.ts';
import { argumentArrayExposed } from './framed-array-exposure.ts';
import { frameDeclarationOf, type FrameBinding } from './framed-bindings.ts';
import { bindingIdentifiers } from './scope.ts';

/** A literal supplies a snapshot while the references it follows stay unexposed. */
export function unchangedSnapshotSelection(
  expression: Expression,
  references: readonly Identifier[],
): boolean {
  if (references.length === 0) return true;
  const bindings = new Set<FrameBinding>();
  const reads = new Set(references);
  for (const reference of references) {
    const binding = frameDeclarationOf(reference);
    if (binding === undefined && isGlobalUndefined(reference)) continue;
    if (
      binding === undefined ||
      (!isParameterDeclaration(binding) && !isVariableDeclaration(binding))
    )
      return false;
    bindings.add(binding);
    for (const declared of bindingIdentifiers(binding.name)) reads.add(declared);
  }
  return !argumentArrayExposed(expression, bindings, (read) => reads.has(read), 'lexical');
}

export function primitiveSnapshotValue(value: Expression, kinds: ReadonlySet<SyntaxKind>): boolean {
  return kinds.has(value.kind) || (isIdentifier(value) && isGlobalUndefined(value));
}

/** Checks whether this identifier names the global `undefined` in its lexical scope. */
function isGlobalUndefined(value: Identifier): boolean {
  return value.text === 'undefined' && globalPathOf(value) !== undefined;
}
