import { isIdentifier, type Node } from 'typescript/ast';

/** `names`, and each name `node`'s code spells — declared, read, or a property's. */
export function spelledIn(node: Node, names: Set<string>): Set<string> {
  if (isIdentifier(node)) {
    names.add(node.text);
  }
  node.forEachChild((child) => {
    spelledIn(child, names);
  });
  return names;
}
