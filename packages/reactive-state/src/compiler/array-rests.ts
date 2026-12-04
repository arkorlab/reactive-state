import {
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isIdentifier,
  isSpreadElement,
  type Node,
} from 'typescript/ast';

/**
 * Whether a name a pattern binds is taken through the rest of an array's pattern, `[, ...rest]`
 * (`written-aliases.ts`, `lent-values.ts`): a copy whose elements are those of what the pattern is
 * given past the places before the rest — `rest[0]` the given's second of `[, ...rest]` — which the
 * keys a pattern reads down to a name (`takenApart`) do not count; the walk reads the name as
 * anything within what the pattern is given.
 */

/** Whether `at`, between a name and the pattern that binds it, is the rest of an array's pattern. */
function arrayRest(at: Node): boolean {
  return (
    (isBindingElement(at) && at.dotDotDotToken !== undefined && isArrayBindingPattern(at.parent)) ||
    (isSpreadElement(at) && isArrayLiteralExpression(at.parent))
  );
}

/**
 * Whether `name` is bound by `pattern` — a declaration's, a parameter's, a loop's, or what an
 * assignment writes into — through the rest of an array's pattern (see above).
 */
export function throughArrayRest(pattern: Node, name: string): boolean {
  let found = false;
  const visit = (at: Node): void => {
    if (found) {
      return;
    }
    if (isIdentifier(at) && at.text === name) {
      for (let up: Node = at; up !== pattern && !found; up = up.parent) {
        found = arrayRest(up);
      }
      return;
    }
    at.forEachChild(visit);
  };
  visit(pattern);
  return found;
}
