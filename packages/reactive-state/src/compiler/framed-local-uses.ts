import {
  type Identifier,
  type Node,
  isIdentifier,
  isParameterDeclaration,
  isVariableDeclaration,
} from 'typescript/ast';

import { frameBindingOf, frameDeclarationOf, type FrameBinding } from './framed-bindings.ts';
import { isTypeOnly, readsBinding } from './scope.ts';

/** The reads of each parameter and variable of a file, found once for every question asked of it. */
const USES = new WeakMap<Node, ReadonlyMap<FrameBinding, readonly Identifier[]>>();
const LEXICAL_USES = new WeakMap<Node, ReadonlyMap<FrameBinding, readonly Identifier[]>>();

/**
 * The identifiers of the file `root` that read a parameter or variable, each name but the one that
 * declares it, and none in a type. A question about the uses of one binding reads those of it, not
 * the file again: a file with a binding for each of n arrays, each asked of, is read once and not n
 * times. A lexical reader also counts bindings whose member path is unavailable, including shifted
 * array rest names.
 */
export function bindingUses(
  root: Node,
  binding: FrameBinding,
  lexical = false,
): readonly Identifier[] {
  const indexed = lexical ? LEXICAL_USES : USES;
  let uses = indexed.get(root);
  if (uses === undefined) {
    uses = usesOfBindings(root, lexical);
    indexed.set(root, uses);
  }
  return uses.get(binding) ?? [];
}

function usesOfBindings(
  root: Node,
  lexical: boolean,
): ReadonlyMap<FrameBinding, readonly Identifier[]> {
  const uses = new Map<FrameBinding, Identifier[]>();
  const pending: Node[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (isIdentifier(node)) noteUse(uses, node, lexical);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return uses;
}

/** A name that reads a binding other than the one it declares is a use of it. */
function noteUse(uses: Map<FrameBinding, Identifier[]>, name: Identifier, lexical: boolean): void {
  if (!readsBinding(name)) return;
  const selected = lexical ? frameDeclarationOf(name) : frameBindingOf(name)?.binding;
  if (
    selected === undefined ||
    (!isVariableDeclaration(selected) && !isParameterDeclaration(selected)) ||
    name === selected.name
  )
    return;
  const held = uses.get(selected);
  if (held === undefined) uses.set(selected, [name]);
  else held.push(name);
}
