import {
  isCallExpression,
  isDecorator,
  isParameterDeclaration,
  isSourceFile,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { runsAsGiven } from './runs-as-given.ts';
import { useOf } from './uses.ts';

/** The functions whose bodies run when they are called, not where they stand. */
const FUNCTIONS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrowFunction,
  SyntaxKind.Constructor,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.FunctionExpression,
  SyntaxKind.GetAccessor,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.SetAccessor,
]);

/** Whether `node` is a function whose body runs when it is called, not where it stands. */
export function isFunctionLike(node: Node): boolean {
  return FUNCTIONS.has(node.kind);
}

/** What an object or a class holds that is a function, with a name and decorators run as it is made. */
type Owned = Node & { readonly body?: Node | undefined };

function isOwned(node: Node): node is Owned {
  return (
    node.kind === SyntaxKind.Constructor ||
    node.kind === SyntaxKind.GetAccessor ||
    node.kind === SyntaxKind.MethodDeclaration ||
    node.kind === SyntaxKind.SetAccessor
  );
}

/** Whether `fn`, a function, is called where it is written, once: `(() => Date.now())()`, past casts too. */
function isCalledInPlace(fn: Node): boolean {
  const { at, parent } = useOf(fn);
  return isCallExpression(parent) && parent.expression === at;
}

/**
 * Whether `node` runs elsewhere than where it stands: a function, when it is called — but one
 * called where it is written, or given to a call that runs it as it is made (`runsAsGiven`), runs there, and of a method or an accessor of an object or a class,
 * only its parameters and its body run when it is called: its computed key and its decorators, and
 * its parameters' decorators, run as the object or the class is made.
 */
export function runsElsewhere(node: Node): boolean {
  if (isSourceFile(node)) {
    return false;
  }
  const { parent } = node;
  if (isParameterDeclaration(parent) && isOwned(parent.parent)) {
    return !isDecorator(node);
  }
  if (isOwned(parent)) {
    return node === parent.body;
  }
  return isFunctionLike(node) && !isOwned(node) && !isCalledInPlace(node) && !runsAsGiven(node);
}
