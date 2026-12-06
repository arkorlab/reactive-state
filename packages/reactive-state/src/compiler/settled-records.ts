import {
  type Expression,
  isArrayLiteralExpression,
  isOmittedExpression,
  isSpreadElement,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import {
  ANY,
  entered,
  INDEX,
  leftOf,
  type Path,
  reachedAs,
  settledElement,
  WITHIN,
} from './write-paths.ts';

/**
 * What `Promise.allSettled` answers of the elements it is handed, where a write lands in it
 * (`language-answers.ts`): an array of records of its own making, each element's in its place — of
 * a record's `value`, what that element settles with, reached as the code goes on from the `value`
 * (`leftOf`, `reachedAs`), of an array's literal written there that spreads nothing, the element
 * of the place itself, which nothing moves before it is read; of its `status`, text, which holds
 * nothing; of a record itself, made where it stands, nothing; of anything else — its `reason`, a key
 * the compile cannot read, anywhere within — anything within each element, settled.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/**
 * What a record's `value` holds of the elements `given`, of the record at `place`, where `value`
 * lands in it (see above).
 */
function valueOf<Reach>(
  given: Expression,
  place: string,
  value: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const list = unwrapped(given);
  if (
    !INDEX.test(place) ||
    !isArrayLiteralExpression(list) ||
    list.elements.some((each) => isSpreadElement(each))
  ) {
    return parts(given, entered(place, value));
  }
  const element = list.elements[Number(place)];
  return element === undefined || isOmittedExpression(element) ? [] : parts(element, value);
}

/** What `Promise.allSettled`, handed `given`, answers where `path` lands in it (see above). */
export function settledRecordsOf<Reach>(
  given: Expression,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const [place, field] = path.keys;
  const record = place !== undefined && (place === ANY || INDEX.test(place));
  if (record && field === 'value') {
    return valueOf(given, place, reachedAs(leftOf(path, 2), 'settled'), parts);
  }
  if (record && (field === 'status' || (field === undefined && !path.below))) {
    return [];
  }
  return parts(given, settledElement(WITHIN));
}
