import {
  type Identifier,
  type ImportEqualsDeclaration,
  isExternalModuleReference,
  isQualifiedName,
  type Node,
} from 'typescript/ast';

/** The bounded paths followed through one internal import alias before it is followed whole. */
const FOLLOWED = { paths: 8 } as const;
const WHOLE = JSON.stringify([]);

/** An internal import alias's lexical root and literal member path, with alias cycles bounded. */
export function importAliasOf(
  alias: ImportEqualsDeclaration,
  path: readonly string[],
  seen: Map<Node, Set<string>>,
): { readonly name: Identifier; readonly path: readonly string[] } | undefined {
  if (alias.isTypeOnly || isExternalModuleReference(alias.moduleReference)) {
    return undefined;
  }
  const followed = seen.get(alias) ?? new Set<string>();
  const asked = JSON.stringify(path);
  if (followed.has(asked) || followed.has(WHOLE)) {
    return undefined;
  }
  const by = followed.size < FOLLOWED.paths ? path : [];
  followed.add(JSON.stringify(by));
  seen.set(alias, followed);
  const keys = [...by];
  let name = alias.moduleReference;
  while (isQualifiedName(name)) {
    keys.unshift(name.right.text);
    name = name.left;
  }
  return { name, path: keys };
}
