import {
  type ArrowFunction,
  type ConstructorDeclaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  isAwaitExpression,
  isThrowStatement,
  type MethodDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { inElement, type Path, REJECTED, WITHIN } from './write-paths.ts';

/**
 * What code throws where the language hands it on as a value, as the walk of what holds a value
 * reads it (`written-aliases.ts`): what each `throw` written within a block throws — of a function
 * within it too, wherever it runs — of a `try`'s, which its `catch` takes, as what a promise it
 * awaits rejects with (`caught-values.ts`); of a promise's callback written where it is handed, of
 * an executor, of `Promise.try`'s function and of an `async` function, which a promise rejects with.
 * Not what a function the code calls throws.
 */

/** What each `throw` within a block throws, and each `await` awaits. */
interface Thrown {
  readonly thrown: readonly Expression[];
  readonly awaited: readonly Expression[];
}

/** What each block read throws and awaits, by the block. */
const KNOWN = new WeakMap<Node, Thrown>();

/** What each `throw` within `block` throws, and each `await` awaits (see above). */
function thrownWithin(block: Node): Thrown {
  const known = KNOWN.get(block);
  if (known !== undefined) {
    return known;
  }
  const thrown: Expression[] = [];
  const awaited: Expression[] = [];
  const visit = (node: Node): void => {
    if (isThrowStatement(node)) {
      thrown.push(node.expression);
    } else if (isAwaitExpression(node)) {
      awaited.push(node.expression);
    }
    node.forEachChild(visit);
  };
  visit(block);
  const found = { awaited, thrown };
  KNOWN.set(block, found);
  return found;
}

/** What each `throw` within `block` throws, of a function within it too: wherever it runs. */
export function thrownIn(block: Node | undefined): readonly Expression[] {
  return block === undefined ? [] : thrownWithin(block).thrown;
}

/** What each `await` within `block` awaits, of a function within it too: wherever it runs. */
export function awaitedIn(block: Node): readonly Expression[] {
  return thrownWithin(block).awaited;
}

/**
 * Where what a promise rejects with lands, of `path`, where a write lands in the promise: past its
 * rejection (`REJECTED`), or anywhere within, of a write anywhere within the promise — as a function
 * handed it may write; none of another place.
 */
export function rejectedAt(path: Path): Path | undefined {
  if (path.keys[0] === REJECTED) {
    return inElement(path);
  }
  return path.below && path.keys.length === 0 ? WITHIN : undefined;
}

/** Whether `fn` is an `async` function: one whose promise rejects with what it throws. */
export function isAsync(
  fn:
    | ArrowFunction
    | ConstructorDeclaration
    | FunctionDeclaration
    | FunctionExpression
    | MethodDeclaration,
): boolean {
  return fn.modifiers?.some((each) => each.kind === SyntaxKind.AsyncKeyword) === true;
}
