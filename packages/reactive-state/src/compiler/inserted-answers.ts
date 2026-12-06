import type { Expression, Node } from 'typescript/ast';

import { ANY, inElement, isItself, type Path } from './write-paths.ts';

/**
 * What the language's methods that change what they are called of in place, and answer it, put in
 * it, where a write lands in what they answer (`language-answers.ts`): of `fill` and `add`, the value
 * they are handed, an element — `Array(1).fill(target)[0]`, `new Set().add(target)` — and of `set`,
 * the value, what its key holds and a pair's second place, and the key, a pair's first place.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** What the method `name` puts in what it is called of of what it is handed (`given`) (see above). */
export function insertedBy<Reach>(
  name: string,
  given: readonly Expression[],
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const [first, second] = given;
  if (first === undefined || isItself(path)) {
    return [];
  }
  const rest = inElement(path);
  if (name === 'add' || name === 'fill') {
    return parts(first, rest);
  }
  if (name !== 'set') {
    return [];
  }
  // The value what its key holds, and a pair's second place; the key a pair's first place alone —
  // either, of a place the code does not say — or where a write may land anywhere within a pair.
  const [place] = rest.keys;
  const unsaid = place === ANY;
  const values =
    second === undefined
      ? []
      : [
          ...parts(second, rest),
          ...(place === '1' || unsaid ? parts(second, inElement(rest)) : []),
        ];
  const within = place === undefined && rest.below;
  const keyAt = place === '0' || unsaid ? inElement(rest) : rest;
  return [...values, ...(place === '0' || unsaid || within ? parts(first, keyAt) : [])];
}
