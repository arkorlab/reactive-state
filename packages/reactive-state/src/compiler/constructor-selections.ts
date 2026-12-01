import {
  type BindingElement,
  type BindingName,
  type Expression,
  isArrayBindingPattern,
  isBindingElement,
  isIdentifier,
  type Node,
} from 'typescript/ast';

import { bindingIdentifiers } from './scope.ts';
import { type Keys, memberName } from './write-declarations.ts';

/**
 * Where a selection of what a constructor is handed stands (`write-constructor-actuals.ts`), and how
 * it reads through a pattern a formal or a local name takes it apart by: a member by its name, an
 * element by its place, and the rest of an array from its place on — `states[0]` of `[first,
 * ...states]` is the element at `1` — where an index the code computes, or a read of the rest's
 * elements, may be any element of it; a member of an object's rest is the member of that name.
 */

/** Where a selection stands: the keys read before the query's rest, and the query's keys consumed. */
export interface At {
  readonly keys: Keys;
  readonly consumed: number;
}

/** What a selection is of: a query's keys, and whether what it ends at is read past itself. */
interface Read {
  readonly query: readonly string[];
  readonly deep: boolean;
}

/** A step a pattern takes from what it is given down to a name: a key, or the rest of an array. */
type PatternStep = { readonly key: string | undefined } | { readonly from: number };

/** The steps a pattern takes down to a name, the nearest first, and each default along them. */
interface Pattern {
  readonly steps: readonly PatternStep[];
  /** Each default, with how many of the steps lie below it. */
  readonly defaults: readonly { readonly value: Expression; readonly below: number }[];
}

const INDEX = /^(?:0|[1-9]\d*)$/u;

/** The key a selection reads next, or none where it reads none further. */
export function nextKey(
  at: At,
  query: readonly string[],
): { readonly key: string | undefined } | undefined {
  if (at.keys.length > 0) return { key: at.keys[0] };
  return at.consumed < query.length ? { key: query[at.consumed] } : undefined;
}

/** The selection past its next key. */
export function pastKey(at: At): At {
  return at.keys.length > 0
    ? { keys: at.keys.slice(1), consumed: at.consumed }
    : { keys: [], consumed: at.consumed + 1 };
}

/** The place in an array a key names, where it names one. */
export function placeOf(key: string): number | undefined {
  const place = Number(key);
  return INDEX.test(key) && Number.isSafeInteger(place) ? place : undefined;
}

/** The key a member of an object's pattern written by its own name takes: `box` of `{ box }`. */
function bindingKey(name: BindingName | undefined): string | undefined {
  return name !== undefined && isIdentifier(name) ? name.text : undefined;
}

/**
 * The steps `binding` takes down to `name`, the nearest first — a member's name, an element's
 * place, the rest of an array from its place on; none of an object's rest, which keeps the keys it
 * holds — and each default along them.
 */
export function patternSteps(binding: BindingName, name: string): Pattern {
  const steps: PatternStep[] = [];
  const defaults: { readonly value: Expression; readonly below: number }[] = [];
  const bound = bindingIdentifiers(binding).find((each) => each.text === name);
  for (let at: Node | undefined = bound; at !== undefined && at !== binding; at = at.parent) {
    if (!isBindingElement(at)) continue;
    if (at.initializer !== undefined) defaults.push({ value: at.initializer, below: steps.length });
    const step = stepOf(at);
    if (step !== undefined) steps.push(step);
  }
  return { steps, defaults };
}

/** The step `element` takes off what its pattern is given: none of an object's rest. */
function stepOf(element: BindingElement): PatternStep | undefined {
  const pattern = element.parent;
  if (isArrayBindingPattern(pattern)) {
    const place = pattern.elements.indexOf(element);
    return element.dotDotDotToken === undefined ? { key: String(place) } : { from: place };
  }
  if (element.dotDotDotToken !== undefined) return undefined;
  const { propertyName } = element;
  return { key: propertyName === undefined ? bindingKey(element.name) : memberName(propertyName) };
}

/**
 * Of the rest of an array from `from` on, the element the selection reads next, `from` past its
 * index: any where the code computes the key, or where the rest's elements are read; none of a named
 * member of the fresh array — its length, a method — nor of the array itself.
 */
function restOf(from: number, at: At, read: Read): At | undefined {
  const next = nextKey(at, read.query);
  if (next === undefined)
    return read.deep ? { keys: [undefined], consumed: at.consumed } : undefined;
  const past = pastKey(at);
  if (next.key === undefined) return { keys: [undefined, ...past.keys], consumed: past.consumed };
  const place = placeOf(next.key);
  return place === undefined
    ? undefined
    : { keys: [String(from + place), ...past.keys], consumed: past.consumed };
}

/**
 * The selection of what a pattern is given that `at`, of a name it binds, reads past `steps`; none
 * where it reads a member of a fresh rest, which holds nothing it is given.
 */
export function throughPattern(steps: readonly PatternStep[], at: At, read: Read): At | undefined {
  let selection: At | undefined = at;
  for (const step of steps) {
    if (selection === undefined) return undefined;
    selection =
      'key' in step
        ? { keys: [step.key, ...selection.keys], consumed: selection.consumed }
        : restOf(step.from, selection, read);
  }
  return selection;
}
