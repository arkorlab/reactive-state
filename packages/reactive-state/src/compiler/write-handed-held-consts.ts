import { type Identifier, isIdentifier, isVariableDeclaration, type Node } from 'typescript/ast';

import { constantInitializer } from './framed-sources.ts';
import { sameNode } from './write-handed-formals.ts';
import { type Named, referencesOf } from './write-handed-references.ts';
import { scopeOf } from './write-handed-syntax.ts';

/**
 * The name of a whole `const` that `at` is the initializer of, as `referencesOf` reads it:
 * `value` of `const value = this.box`, which holds what `at` is.
 */
export function holdingConst(at: Node): Named | undefined {
  const declaration = at.parent;
  if (!isVariableDeclaration(declaration) || !isIdentifier(declaration.name)) return undefined;
  if (!sameNode(declaration.initializer, at) || constantInitializer(declaration.name) === undefined)
    return undefined;
  return { name: declaration.name, declaration, scope: scopeOf(declaration) };
}

/** How code uses a value: changes it, answers it as it is, or reads it. */
type Use = 'answers' | 'changes' | 'reads';

/** The strongest of how `classify` says each read of what `holder` names uses it: changes, then answers, else reads. */
export function strongestUse(holder: Named, classify: (reference: Identifier) => Use): Use {
  let strongest: Use = 'reads';
  for (const reference of referencesOf(holder)) {
    const use = classify(reference);
    if (use === 'changes') return use;
    if (use === 'answers') strongest = use;
  }
  return strongest;
}
