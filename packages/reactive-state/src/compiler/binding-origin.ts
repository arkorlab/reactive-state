import {
  type Expression,
  isAccessExpression,
  isIdentifier,
  isVariableDeclaration,
  type Node,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapExpression } from './bounded.ts';
import { calleeOf, isInvocation } from './method-invocations.ts';
import { bindingRead, constantMemberName } from './nearest-declarations.ts';
import { useOf } from './uses.ts';

/** A value selected from a source expression, with a known path of member keys. */
export interface BindingPath {
  readonly root: Node;
  readonly keys: readonly string[];
}

/** A member use can also pass its entire receiver as `this`. */
export function selectedMember(
  read: Node,
): { readonly key: string; readonly receiver: boolean } | undefined {
  const { at, parent } = useOf(read);
  if (!isAccessExpression(parent) || parent.expression !== at) return;
  const key = constantMemberName(parent);
  if (key === undefined) return;
  const use = useOf(parent);
  return { key, receiver: isInvocation(use.parent) && calleeOf(use.parent) === use.at };
}

/** Member selection, whether the member was named in a binding pattern or at a read. */
export function pathOf(source: Expression, selected: readonly string[] = []): BindingPath {
  let root = unwrapExpression(source);
  const keys = selected.toReversed();
  while (isAccessExpression(root)) {
    const key = constantMemberName(root);
    if (key === undefined) break;
    keys.push(key);
    root = unwrapExpression(root.expression);
  }
  return { keys: keys.toReversed(), root };
}

/** Each lexical name a value is known by, following declarations without executing a call. */
export function* originsOf(
  expression: Expression,
  follow?: (binding: VariableDeclaration) => boolean,
  selection: readonly string[] = [],
): Generator<BindingPath> {
  const seen = new Set<Node>();
  let path = pathOf(expression, selection);
  for (;;) {
    yield path;
    if (!isIdentifier(path.root)) return;
    const selected = bindingRead(path.root, path.keys);
    if (!selected || !isVariableDeclaration(selected.binding)) return;
    const { binding, keys } = selected;
    if (!binding.initializer || seen.has(binding) || follow?.(binding) === false) return;
    seen.add(binding);
    path = pathOf(binding.initializer, keys);
  }
}
