import { type CallExpression, isCallExpression, isIdentifier, type Node } from 'typescript/ast';

import { isFunctionLike } from './answers.ts';
import { originsOf } from './binding-origin.ts';
import { orderedReactHook } from './browser-only.ts';
import { declaredHook, HOOK_NAME } from './native-state-wrappers.ts';
import { readOnce } from './read-once.ts';
import { isTypeOnly } from './scope.ts';

export { HOOK_NAME } from './native-state-wrappers.ts';

/** The same callee identity applies to admission and to hook ordering in every candidate. */
const callsHook = readOnce((call: CallExpression): boolean => {
  for (const path of originsOf(call.expression)) {
    const { keys, root } = path;
    const name = keys.at(-1) ?? (isIdentifier(root) ? root.text : undefined);
    if (
      (name !== undefined && HOOK_NAME.test(name)) ||
      orderedReactHook(path) ||
      declaredHook(path)
    )
      return true;
  }
  return false;
});

/** Keep the distinction between calls during evaluation and calls nested in a closure. */
const hooksIn = readOnce((statement: Node) => {
  const all: CallExpression[] = [];
  const immediate: CallExpression[] = [];
  const pending = [{ node: statement, nested: false }];
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const { node, nested } = entry;
    if (isTypeOnly(node)) continue;
    if (isCallExpression(node) && callsHook(node)) {
      all.push(node);
      if (!nested) immediate.push(node);
    }
    const deferred = nested || isFunctionLike(node);
    node.forEachChild((child) => {
      pending.push({ node: child, nested: deferred });
    });
  }
  return { all, immediate };
});

/** Only calls evaluated with the statement participate in its hook order. */
export function hooksCalled(node: Node): readonly CallExpression[] {
  return hooksIn(node).immediate;
}

/** A function inside a conditional region may itself be invoked on only one path. */
export function branchHook(node: Node): CallExpression | undefined {
  return hooksIn(node).all[0];
}
