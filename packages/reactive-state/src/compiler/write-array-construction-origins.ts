import { type Expression, isCallExpression, isNewExpression } from 'typescript/ast';

import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { constantNumber } from './numbers.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  containedContext,
  elementContext,
  followedWithin,
  heldByCall,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

const ARRAY = new Set(['Array']);
type Scene = Parameters<typeof containedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
interface Selection {
  readonly keys: readonly (string | undefined)[];
  readonly own: number;
  readonly inherited: boolean;
}
interface Construction {
  readonly value: Expression;
  readonly path: readonly string[];
  readonly scene: Scene;
  readonly selection: Selection;
}
interface UnknownSelection {
  readonly keys: readonly (string | undefined)[];
  readonly elements: boolean;
}

/**
 * A native Array result keeps its selected original argument, apart from its fresh shell. A layer
 * that wraps the one before in both arms of a conditional reads that layer once for each arm, in a
 * scene of its own, so the reads of a chain of them count as follows of the construction
 * (`followedWithin`): past the bound the array holds what the code does not show.
 */
export function heldByArrayConstruction(
  input: Construction,
  held: Hold,
): readonly HeldImport[] | undefined {
  const { value, path, scene, selection } = input;
  if (
    (!isCallExpression(value) && !isNewExpression(value)) ||
    !framedNativeConstructor(value.expression, ARRAY)
  )
    return undefined;
  const args = framedArgumentPrefix(value, value.arguments ?? [], Infinity);
  if (args.unknown || (args.alternatives?.length ?? 0) > 0) return undefined;
  const prior = isCallExpression(value) ? heldByCall(value, path, scene, held) : [];
  const unknown = unknownSelection(selection);
  if (unknown !== undefined) {
    const read = followedWithin(value, () =>
      heldUnknownArguments(args.values, unknown, scene, held),
    );
    return [...prior, ...read];
  }
  const key = path[0];
  if (key === undefined) {
    const read = followedWithin(value, () =>
      heldUnknownArguments(args.values, { keys: [], elements: false }, scene, held),
    );
    return [...prior, ...read];
  }
  if (!/^(?:0|[1-9]\d*)$/u.test(key)) return prior;
  const selected = args.values[Number(key)];
  if (
    selected === undefined ||
    (args.values.length === 1 && constantNumber(selected) !== undefined)
  )
    return prior;
  const context = returnedContext(shiftedContext(containedContext(scene), 1));
  return [...prior, ...followedWithin(value, () => held(selected, path.slice(1), context))];
}

/** An unknown first slot preserves following keys; an earlier unknown may arrive through an alias. */
function unknownSelection(selection: Selection): UnknownSelection | undefined {
  const { keys, own, inherited } = selection;
  const explicit = keys.length > 0 && keys[0] === undefined;
  if (!explicit && !(inherited && own === 0)) return undefined;
  const rest = explicit ? keys.slice(1) : keys;
  return { keys: rest, elements: inherited || rest.includes(undefined) };
}

/** Every original argument remains possible except a single numeric Array length. */
function heldUnknownArguments(
  values: readonly Expression[],
  selection: UnknownSelection,
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const first = values[0];
  if (first !== undefined && values.length === 1 && constantNumber(first) !== undefined) return [];
  const elementScene = elementContext(scene, selection.elements);
  const context = returnedContext(shiftedContext(containedContext(elementScene), 1));
  const keys = knownKeys(selection.keys);
  return values.flatMap((candidate) => held(candidate, keys, context));
}
