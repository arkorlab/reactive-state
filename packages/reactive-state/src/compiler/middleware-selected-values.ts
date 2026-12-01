import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { memberPath } from './exported-values.ts';
import { middlewareLiteralContents } from './middleware-literal-containers.ts';
import { middlewareLiteralReplacement } from './middleware-literal-replacements.ts';
import { copiedBelow, restElementOf } from './middleware-rest-copies.ts';
import { holds, selectedValue } from './middleware-selections.ts';

/** Original source predicates keep the retained collection separate from fresh literal holders. */

interface CollectionReading {
  readonly held: (value: Expression) => boolean;
  readonly same: (name: Identifier) => boolean;
  readonly reflected: (value: Expression) => boolean;
  readonly select: (value: Expression) => Expression | undefined;
  readonly alias: (name: Identifier) => boolean;
}

/** A finite original-node worklist retains each direct proof before expanding literal contents. */
export function middlewareCollectionArgument(
  argument: Expression,
  reading: CollectionReading,
): boolean {
  const pending = [argument];
  const seen = new Set<Expression>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (reading.held(value)) return true;
    const path = memberPath(value);
    if (!isIdentifier(path.root) || !reading.same(path.root)) {
      if (reading.reflected(value)) return true;
      pending.push(...middlewareLiteralContents(value));
      continue;
    }
    if (selectedCollection(value, reading)) return true;
    if (path.keys.length === 0 && reading.alias(path.root)) return true;
  }
  return false;
}

/** The original selected expression retains only its literal collection identity. */
function selectedCollection(value: Expression, reading: CollectionReading): boolean {
  const selected = reading.select(value);
  return (
    selected !== undefined &&
    (isObjectLiteralExpression(selected) || isArrayLiteralExpression(selected))
  );
}

/** Whether the code selects `argument` as `collection`, a literal holding it, or what a rest copy shares. */
export function middlewareHeldArgument(
  argument: Expression,
  declared: Identifier,
  collection: Expression,
): boolean {
  const value = selectedValue(argument);
  const rest = restElementOf(declared);
  if (rest === undefined) {
    const replacement = middlewareLiteralReplacement(argument);
    if (replacement !== undefined) {
      if ('removed' in replacement) return false;
      return holds(selectedValue(replacement.value) ?? replacement.value, collection, true);
    }
  }
  if (
    rest === undefined ||
    (!isObjectLiteralExpression(collection) && !isArrayLiteralExpression(collection))
  )
    return holds(value ?? argument, collection, true);
  return (
    holds(value ?? argument, collection, true, (candidate) => {
      return (
        (isObjectLiteralExpression(candidate) || isArrayLiteralExpression(candidate)) &&
        copiedBelow(candidate, collection, rest)
      );
    }) || copiedBelow(value, collection, rest)
  );
}

/** A proven original read supersedes an initializer; unsupported reads keep the prior ancestor walk. */
export function middlewareSelectedMutation(
  expression: Expression,
  collection: Expression,
): boolean {
  let receiver = expression;
  for (;;) {
    const replacement = middlewareLiteralReplacement(receiver);
    if (replacement !== undefined) {
      if ('removed' in replacement) return false;
      return selectedValue(replacement.value) === collection;
    }
    if (selectedValue(receiver) === collection) return true;
    if (!isPropertyAccessExpression(receiver) && !isElementAccessExpression(receiver)) return false;
    receiver = unwrapped(receiver.expression);
  }
}
