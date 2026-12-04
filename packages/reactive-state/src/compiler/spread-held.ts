import { type Expression, isSpreadElement, type Node } from 'typescript/ast';

import { isItself, type Path, WITHIN } from './write-paths.ts';

/**
 * What a class of the language's that reads what it is handed by place holds of a spread, which may
 * fall at any place (`language-answers.ts`).
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/**
 * The classes that read a function they are handed, a promise's executor, a proxy's handler, which
 * no walk of what a spread holds reaches into: each reads a spread itself, as anything.
 */
const FUNCTIONS_READ: ReadonlySet<string> = new Set(['Promise', 'Proxy']);

/** Whether what a class (`global`) is handed first is a spread `spreadHeld` reads. */
export function spreadFirst(global: string, first: Expression): boolean {
  return isSpreadElement(first) && !FUNCTIONS_READ.has(global);
}

/** What `each`, of what a class is handed, holds as it is read: a spread, what it spreads. */
export function spreadOf(each: Expression): Expression {
  return isSpreadElement(each) ? each.expression : each;
}

/**
 * What a class (`global`) makes holds of `given`, a spread in its first place: anything within it,
 * where `path` lands below what it makes — or on it, of a class that gives back what it is handed
 * (`givesBack`), `new Object(box)`.
 */
export function spreadHeld<Reach>(
  {
    given,
    global,
    givesBack,
  }: {
    readonly given: readonly Expression[];
    readonly global: string;
    readonly givesBack: (global: string) => boolean;
  },
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  return !givesBack(global) && isItself(path)
    ? []
    : given.flatMap((each) => parts(spreadOf(each), WITHIN));
}
