import {
  type Expression,
  type Identifier,
  type Node,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { readsBinding } from './scope.ts';
import { visibleDeclarationAt } from './write-declarations.ts';

/**
 * What native global holder an expression or whole `const` alias names in its lexical scope,
 * keeping inner-scope shadows apart (`native-global-writes.ts`).
 */

/** Original names retain native identity where unrelated inner scopes shadow the same spelling. */
export function nativeGlobal(node: Node): string | undefined {
  let current = node;
  const seen = new Set<Node>();
  while (isExpression(current) && !seen.has(current)) {
    seen.add(current);
    const root = nativeCallableSource(current).path?.[0];
    if (root !== undefined && (BUILT_INS.has(root) || PLATFORM_ALIKE.has(root))) return root;
    if (isPropertyAccessExpression(current) || isElementAccessExpression(current)) {
      current = current.expression;
      continue;
    }
    if (!isIdentifier(current) || !readsBinding(current)) return undefined;
    const next = nativeGlobalIdentifier(current);
    if (next.name !== undefined) return next.name;
    if (next.value === undefined) return undefined;
    current = next.value;
  }
  return undefined;
}

/** Only whole immutable aliases can preserve this original native holder. */
export function immutableAlias(name: Identifier): Expression | undefined {
  const selection = frameBindingOf(name);
  if (selection === undefined || selection.keys.length > 0) return undefined;
  const { binding } = selection;
  return isVariableDeclaration(binding) &&
    binding.initializer !== undefined &&
    /^const\b/u.test(binding.parent.getText(binding.getSourceFile()))
    ? unwrapped(binding.initializer)
    : undefined;
}

/** An identifier is either a native name in this scope or a source-known whole alias. */
function nativeGlobalIdentifier(name: Identifier): {
  readonly name?: string;
  readonly value?: Expression | undefined;
} {
  if (frameBindingOf(name) !== undefined) return { value: immutableAlias(name) };
  return visibleDeclarationAt(name, name.text) === undefined &&
    (BUILT_INS.has(name.text) || PLATFORM_ALIKE.has(name.text))
    ? { name: name.text }
    : {};
}
