import {
  type Expression,
  isComputedPropertyName,
  isConditionalExpression,
  isObjectLiteralExpression,
  isSpreadAssignment,
  isSpreadElement,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { memberName } from './write-member-names.ts';
import { ANY, inElement, isItself, type Path, under } from './write-paths.ts';

/**
 * What `concat` answers of what it is called of and what it is handed, where a write lands in the
 * answer (`language-answers.ts`): the elements of each — an argument the code shows is no array an
 * element itself (`noArray`), either taken of another; of a spread, each of its elements so.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** `value` where `at` lands in it, as an element of an answer, or the elements of it each so. */
function itselfOrElements<Reach>(
  value: Expression,
  at: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  return [...parts(value, at), ...parts(value, under(ANY, at))];
}

/**
 * Whether `each`, handed to `concat`, is no array of the code's: an object's literal — or either
 * answer of a condition, each one — that spreads nothing and names neither a key it computes nor its
 * prototype, which might make it one `concat` spreads (`Symbol.isConcatSpreadable`).
 */
function noArray(each: Expression): boolean {
  const pending = [each];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const at = unwrapped(next);
    if (isConditionalExpression(at)) {
      pending.push(at.whenTrue, at.whenFalse);
      continue;
    }
    const plain =
      isObjectLiteralExpression(at) &&
      at.properties.every((member) => {
        return (
          !isSpreadAssignment(member) &&
          !isComputedPropertyName(member.name) &&
          memberName(member.name) !== '__proto__'
        );
      });
    if (!plain) {
      return false;
    }
  }
  return true;
}

/** What `concat` answers of `receiver` and what it is handed (`given`), where `path` lands in it. */
export function concatenated<Reach>(
  receiver: Expression,
  given: readonly Expression[],
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  if (isItself(path)) {
    return [];
  }
  const rest = inElement(path);
  const handed = given.flatMap((each) => {
    if (isSpreadElement(each)) {
      return itselfOrElements(each.expression, under(ANY, rest), parts);
    }
    return noArray(each) ? parts(each, rest) : itselfOrElements(each, rest, parts);
  });
  return [...parts(receiver, under(ANY, rest)), ...handed];
}
