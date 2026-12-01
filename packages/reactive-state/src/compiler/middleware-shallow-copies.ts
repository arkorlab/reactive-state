import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isCallExpression,
  isIdentifier,
  isSpreadElement,
  isVariableDeclaration,
  type Node,
} from 'typescript/ast';

import { readsOf } from './local-module-reads.ts';
import { memberChain } from './local-write-paths.ts';

/** Methods whose result holds the array's own elements, as a shallow copy does. */
const COPYING_METHODS: ReadonlySet<string> = new Set([
  'concat',
  'entries',
  'filter',
  'flat',
  'slice',
  'toReversed',
  'toSorted',
  'toSpliced',
  'values',
  'with',
]);

/**
 * Whether the code copies the collection, as a shallow copy does: the copy holds its elements
 * themselves, so what the code does to them through it is not followed, and the copy is refused
 * wherever it goes, bound or not. A name bound to the whole collection is read as the collection is.
 * A member of it is not read: `params.id.slice(0, 8)` copies a text.
 */
export function copied(owner: Node, declared: Identifier): boolean {
  const names = [declared];
  const seen = new Set(names);
  for (let name = names.pop(); name !== undefined; name = names.pop()) {
    const isRead = readsOf(name, owner);
    const pending: Node[] = [owner];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isRead(node)) {
        const { keys, top } = memberChain(node);
        if (makesCopy(top, keys)) return true;
        const alias = wholeName(top, keys);
        if (alias !== undefined && !seen.has(alias)) {
          seen.add(alias);
          names.push(alias);
        }
      }
      node.forEachChild((child) => {
        pending.push(child);
      });
    }
  }
  return false;
}

/** Whether `top`, a read of the collection reached by `keys`, is what a shallow copy of it is made of. */
function makesCopy(top: Expression, keys: readonly (string | undefined)[]): boolean {
  const { parent } = top;
  if (isCallExpression(parent) && parent.expression === top) {
    const [method, ...rest] = keys;
    return method !== undefined && rest.length === 0 && COPYING_METHODS.has(method);
  }
  return keys.length === 0 && isSpreadElement(parent) && isArrayLiteralExpression(parent.parent);
}

/** The name a whole collection is bound to by a declaration, `const alias = collection`. */
function wholeName(top: Expression, keys: readonly (string | undefined)[]): Identifier | undefined {
  const { parent } = top;
  return keys.length === 0 &&
    isVariableDeclaration(parent) &&
    parent.initializer === top &&
    isIdentifier(parent.name)
    ? parent.name
    : undefined;
}
