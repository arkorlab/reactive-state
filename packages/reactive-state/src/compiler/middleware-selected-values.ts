import {
  type CallExpression,
  type Expression,
  type NewExpression,
  type TaggedTemplateExpression,
  type Identifier,
  isArrayLiteralExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { memberPath } from './exported-values.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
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

/** Written arguments use their known parameters; an unresolved spread leaves later positions open. */
export function middlewareArgumentsMayWrite(
  call: CallExpression | NewExpression | TaggedTemplateExpression,
  retains: (argument: Expression) => boolean,
  writes: (index: number) => boolean,
): boolean {
  const writesArgument = (argument: Expression, index: number): boolean =>
    retains(argument) && writes(index);
  if (isTaggedTemplateExpression(call))
    return tagSubstitutions(call).some((argument, index) => writesArgument(argument, index + 1));
  const given = call.arguments ?? [];
  const prefix = framedArgumentPrefix(call, given, Infinity);
  if (!prefix.unknown && (prefix.alternatives?.length ?? 0) === 0)
    return prefix.values.some((argument, index) => writesArgument(argument, index));
  // An exposed spread may suggest a first value without proving its position.
  const firstSpread = Math.max(
    0,
    given.findIndex((argument) => isSpreadElement(argument)),
  );
  return (
    given.slice(0, firstSpread).some((argument, index) => writesArgument(argument, index)) ||
    possibleArguments(call, given.slice(firstSpread)).some((argument) => retains(argument))
  );
}

/** Unknown callable positions retain spread containers and their existing written tuple candidates. */
function possibleArguments(
  call: CallExpression | NewExpression,
  given: readonly Expression[],
): readonly Expression[] {
  return given.flatMap((argument) => {
    if (!isSpreadElement(argument)) return [argument];
    const prefix = framedArgumentPrefix(call, [argument], Infinity);
    return [argument.expression, ...prefix.values, ...(prefix.alternatives ?? [])];
  });
}

/** A tag's substitutions start after its native strings argument, without fabricating that array. */
function tagSubstitutions(tag: TaggedTemplateExpression): readonly Expression[] {
  return isTemplateExpression(tag.template)
    ? tag.template.templateSpans.map((span) => span.expression)
    : [];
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
