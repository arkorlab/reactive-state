import { type Identifier, isIdentifier, type Node } from 'typescript/ast';

import { type FrameDeclaration, frameDeclarationOf } from './framed-bindings.ts';
import { isDeclaredName, readsBinding } from './scope.ts';
import { isTypeSyntax } from './type-syntax.ts';

/**
 * The reads of a name in the code of the scope that declares it (`referencesOf`), read once per
 * scope: a leaf the modules of `write-handed-*.ts` share.
 */

/** A name, the declaration that binds it and the scope its reads are looked for in. */
export interface Named {
  readonly name: Identifier;
  readonly declaration: FrameDeclaration;
  readonly scope: Node;
}

/** The identifiers of each scope's code, by name, read once. */
const NAMES = new WeakMap<Node, ReadonlyMap<string, readonly Identifier[]>>();

/** The reads of `bound` in its scope: identifiers of its name that resolve to its declaration. */
export function referencesOf(bound: Named): readonly Identifier[] {
  let names = NAMES.get(bound.scope);
  if (names === undefined) {
    const found = new Map<string, Identifier[]>();
    const visit = (node: Node): void => {
      if (isTypeSyntax(node)) return;
      if (isIdentifier(node) && !isDeclaredName(node) && readsBinding(node)) {
        const same = found.get(node.text);
        if (same === undefined) found.set(node.text, [node]);
        else same.push(node);
      }
      node.forEachChild(visit);
    };
    bound.scope.forEachChild(visit);
    names = found;
    NAMES.set(bound.scope, names);
  }
  return (names.get(bound.name.text) ?? []).filter(
    (each) => frameDeclarationOf(each) === bound.declaration,
  );
}
