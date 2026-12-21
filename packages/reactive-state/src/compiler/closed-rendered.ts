import {
  isCallExpression,
  isDecorator,
  isExpression,
  isIdentifier,
  isParameterDeclaration,
  isSourceFile,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { reactRenderHook } from './browser-only.ts';
import { isFunctionLike } from './called-functions.ts';
import { isMember, memberName } from './closed-kept-carried.ts';
import { ITERATING } from './closed-kept-lists.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * What of a component's browser part runs elsewhere than as the part renders, read of where each
 * function stands alone, for the operations the part may call as it does
 * (`closed-operation-calls.ts`). A function runs as the part renders where it is called where it is
 * written, and where a call that runs what it is handed is handed it, by a list of their names: a
 * list's methods that call it of each element (`ITERATING`), whatever they are called on;
 * `Array.from`, `Object.groupBy` and `Map.groupBy`, and React's `Children.map` and
 * `Children.forEach`, which take it second; and the hooks of React's that call it then (`HOOKS`).
 * Any other runs elsewhere: an event's handler, an effect, what any other call or a component is
 * handed. Nothing is computed: a callback of an empty list counts, and a method whose name the code
 * computes is none of the list. What a call the list does not name runs as the part first renders
 * is unseen, where React refuses an operation.
 */

/** React's hooks that call a function they are handed as the component renders, by its place. */
const HOOKS: ReadonlyMap<string, number> = new Map([
  ['useMemo', 0],
  ['useReducer', 2],
  ['useState', 0],
  ['useSyncExternalStore', 2],
]);

/** The functions that take what they go over first and the function they call of each second. */
const SECOND: ReadonlySet<string> = new Set(['forEach', 'from', 'groupBy', 'map']);

/** What an object or a class holds that is a function, with a name and decorators run as it is made. */
type Owned = Node & { readonly body?: Node | undefined };

/** Whether `node` is a method, an accessor or a constructor. */
function isOwned(node: Node): node is Owned {
  return (
    node.kind === SyntaxKind.Constructor ||
    node.kind === SyntaxKind.GetAccessor ||
    node.kind === SyntaxKind.MethodDeclaration ||
    node.kind === SyntaxKind.SetAccessor
  );
}

/** Whether `fn`, a function, runs where it stands: called there, or handed to a call of the list (see above). */
function runsThere(fn: Node): boolean {
  const { at, parent } = useOf(fn);
  if (!isCallExpression(parent)) {
    return false;
  }
  if (parent.expression === at) {
    return true;
  }
  const place = isExpression(at) ? parent.arguments.indexOf(at) : -1;
  const callee = insideOf(parent.expression);
  const member = isMember(callee) ? memberName(callee) : undefined;
  const name = reactRenderHook(callee) ?? (isIdentifier(callee) ? callee.text : member);
  if (name !== undefined && HOOKS.has(name)) {
    return HOOKS.get(name) === place;
  }
  return (
    member !== undefined &&
    ((place === 0 && ITERATING.has(member)) || (place === 1 && SECOND.has(member)))
  );
}

/**
 * What runs elsewhere than as `roots`, the code of a browser part, render (see above): of a method,
 * an accessor or a constructor, its parameters and its body — its computed name and its decorators,
 * and its parameters', run as the object or the class is made — but of one whose body is a root,
 * whose parameters' defaults run with it.
 */
export function outsideRendered(roots: readonly Node[]): (node: Node) => boolean {
  const invoked = new Set<Node>();
  for (const root of roots) {
    if (!isSourceFile(root) && isOwned(root.parent) && root.parent.body === root) {
      invoked.add(root.parent);
    }
  }
  return (node) => {
    if (isSourceFile(node)) {
      return false;
    }
    const { parent } = node;
    if (isParameterDeclaration(parent) && isOwned(parent.parent) && !invoked.has(parent.parent)) {
      return !isDecorator(node);
    }
    if (isOwned(parent)) {
      return node === parent.body && !invoked.has(parent);
    }
    return isFunctionLike(node) && !isOwned(node) && !runsThere(node);
  };
}
