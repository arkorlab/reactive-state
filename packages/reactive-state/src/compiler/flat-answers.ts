import { type Expression, isNumericLiteral, type Node } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { ANY, entered, isItself, left, type Path, WITHIN } from './write-paths.ts';

/**
 * What an array's `flat` answers of what it is called of, where a write lands in the answer
 * (`language-answers.ts`): the elements of each element, a level each, as deep as it is told — each
 * as it is, reached as the path says of the answer's element (`entered`) — anywhere within, past
 * what the code shows.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** How deep `flat` is read a level at a time, at most: past it, anywhere within. */
const FLAT = { deepest: 8 } as const;

/** How deep `flat` goes, as `depth` says it: one where it says none; none the code does not show. */
function depthOf(depth: Expression | undefined): number | undefined {
  if (depth === undefined) {
    return 1;
  }
  const at = unwrapped(depth);
  const levels = isNumericLiteral(at) ? Number(at.text) : NaN;
  return Number.isSafeInteger(levels) && levels >= 0 && levels <= FLAT.deepest ? levels : undefined;
}

/**
 * What `flat` answers of `receiver`, as deep as `depth` says (`depthOf`): the elements of each
 * element, a level each — anywhere within, past what the code shows.
 */
export function flattened<Reach>(
  depth: Expression | undefined,
  receiver: Expression,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  if (isItself(path)) {
    return [];
  }
  const levels = depthOf(depth);
  if (levels === undefined) {
    return parts(receiver, WITHIN);
  }
  const reached: Reach[] = [];
  let at = left(path);
  for (let level = 0; level <= levels; level += 1) {
    at = entered(ANY, at);
    reached.push(...parts(receiver, at));
  }
  return reached;
}
