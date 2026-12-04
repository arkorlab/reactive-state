import { type Expression, isCallExpression, isSpreadElement, type Node } from 'typescript/ast';

import { lentOf } from './borrowed-paths.ts';
import { cutWalk } from './returned-answers.ts';
import { type Path, WITHIN } from './write-paths.ts';

/**
 * What a call borrows of the language's functions where the code writes the function by its path
 * (`borrowed-paths.ts`), as the walk of what holds a value reads what it answers (`language-answers.ts`):
 * `Promise.resolve.call(Promise, viewer)`, `Promise.resolve.apply(Promise, [viewer])`,
 * `Promise.resolve.bind(Promise)(viewer)` and `Reflect.apply(Promise.resolve, Promise, [viewer])`
 * answer as `Promise.resolve(viewer)` does — handed what follows `this`, of a list an array's literal
 * writes, its elements. A method of a prototype so borrowed, `Array.prototype.at.call(items, 0)`, is
 * read as a method of the language's called of what it is borrowed for (`language-answers.ts`), but
 * of a name the reading of those knows not, which may answer anything within what it is called of
 * and what it is handed (`anythingOf`); of a list the code does not write, or a spread — where it
 * hands what follows `this`, or `this` itself — what it is handed is not known, and the walk is cut
 * there (`cutWalk`). A function a name holds, borrowed, `const at = Array.prototype.at; at.call(items, 0)`,
 * is not read: which function the name holds is not.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** A function of the language's a call borrows (see above), read as a call of it. */
interface Called {
  readonly kind: 'called';
  /** Its path, `Promise.resolve`. */
  readonly global: string;
  readonly given: readonly Expression[];
  /** What it is borrowed for, its `this`, where the code hands one. */
  readonly self: Expression | undefined;
}

/** A method of a prototype a call borrows: `slice` of `Array.prototype.slice.call(items)`. */
interface Method {
  readonly kind: 'method';
  /** Its name, the last of its path. */
  readonly name: string;
  /** What it is borrowed for: its `this`. */
  readonly self: Expression;
  /** What it is handed; none known of a list the code does not write, or a spread. */
  readonly given: readonly Expression[] | undefined;
}

/** A method of a prototype a call borrows, or a function handed what the code does not show. */
interface Anything {
  readonly kind: 'anything';
  /** What it is called of: its `this`. */
  readonly self: Expression | undefined;
  /** What it is handed; none known of a list the code does not write, or a spread. */
  readonly given: readonly Expression[] | undefined;
}

/** A call of a function of the language's a call borrows (see above). */
export type Borrowed = Called | Method | Anything;

/** Where in the path of a method of a prototype its prototype stands: before its name, the last. */
const METHOD = { owner: -2 } as const;

/**
 * The function of the language's `node` borrows (see above), and what it hands it; none of a
 * construction, nor of a call that borrows no such function.
 */
export function borrowedOf(node: Node): Borrowed | undefined {
  const lent = isCallExpression(node) ? lentOf(node) : undefined;
  if (lent === undefined) {
    return undefined;
  }
  const { given, path, self } = lent;
  const known = given?.some((each) => isSpreadElement(each)) === false ? given : undefined;
  if (!path.includes('prototype')) {
    return known === undefined
      ? { given: known, kind: 'anything', self }
      : { given: known, global: path.join('.'), kind: 'called', self };
  }
  // A method of a prototype, by its name: `slice` of `Array.prototype.slice`.
  const [owner, name] = path.slice(METHOD.owner);
  return self !== undefined && owner === 'prototype' && name !== undefined
    ? { given: known, kind: 'method', name, self }
    : { given: known, kind: 'anything', self };
}

/**
 * What a method of a prototype borrowed, or a function handed what the code does not show, answers
 * (see above): anything within what it is called of and what it is handed; of what it is handed the
 * code does not show, nothing read, and the walk is cut.
 */
export function anythingOf<Reach>(
  { given, self }: Pick<Anything, 'given' | 'self'>,
  parts: Parts<Reach>,
): readonly Reach[] {
  if (given === undefined) {
    cutWalk();
    return [];
  }
  const handed = self === undefined ? given : [self, ...given];
  return handed.flatMap((each) => parts(each, WITHIN));
}
