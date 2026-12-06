import {
  type Expression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { keyOf } from './decode-reads.ts';
import { initializerOf, takenApartOf } from './framed-declarations.ts';

/**
 * The `Request` or the `Response` `stream` is the `body` of: `response.body`, through the constants
 * it is declared by and `const { body } = response` — what a change of the stream changes.
 */
export function bodyOwner(stream: Expression): Expression | undefined {
  const seen = new Set<Expression>();
  let at = unwrapped(stream);
  while (isIdentifier(at) && !seen.has(at)) {
    seen.add(at);
    const taken = takenApartOf(at);
    if (taken !== undefined) return taken.key === 'body' ? taken.of : undefined;
    const initial = initializerOf(at);
    if (initial === undefined) return undefined;
    at = unwrapped(initial);
  }
  return (isPropertyAccessExpression(at) || isElementAccessExpression(at)) && keyOf(at) === 'body'
    ? at.expression
    : undefined;
}
