import {
  type BindingElement,
  type BindingName,
  type Expression,
  isBindingElement,
  isIdentifier,
  isObjectBindingPattern,
  type Node,
} from 'typescript/ast';

import { patternKey } from './code-globals.ts';
import { bindingIdentifiers } from './scope.ts';
import { type Given, type Keys, memberName } from './write-declarations.ts';

/**
 * The key `element`, of an object's pattern, takes its member by: `box` of `{ box: held }`, of `{
 * ['box']: held }`, of `{ box }` (`memberName`).
 */
export function bindingMemberName(element: BindingElement): string | undefined {
  if (element.propertyName !== undefined) {
    return memberName(element.propertyName);
  }
  return element.name !== undefined && isIdentifier(element.name) ? element.name.text : undefined;
}

/** Static sibling property keys excluded before `rest` in an object binding pattern. */
export function excludedObjectKeys(rest: BindingElement): ReadonlySet<string> | undefined {
  if (!isObjectBindingPattern(rest.parent)) return undefined;
  const excluded = new Set<string>();
  for (const element of rest.parent.elements) {
    if (element === rest) break;
    const key = bindingMemberName(element) ?? patternKey(element);
    if (key === undefined) return undefined;
    excluded.add(key);
  }
  return excluded;
}

/** Where a name a pattern takes apart comes from: by keys off what the pattern is given, or a default. */
interface Taken {
  /** The keys it is taken by off what the pattern is given: a member's name, an element's place. */
  readonly keys: Keys;
  /** Each default given along them — `box` of `{ missing = box }` — with the keys left below it. */
  readonly defaults: readonly Given[];
}

/**
 * Where `name`, of the pattern `binding`, comes from: the key of each pattern it is taken apart in,
 * down to it — a member's name, an element's place, none of a rest — and each default along them.
 * An exact reader can keep an unknown key when the pattern further destructures a rest value.
 */
export function takenApart(
  binding: BindingName,
  name: string,
  rest: 'omit' | 'unknown' = 'omit',
): Taken {
  const keys: (string | undefined)[] = [];
  const defaults: { readonly value: Expression; readonly depth: number }[] = [];
  let pattern: BindingName = binding;
  while (!isIdentifier(pattern)) {
    const elements: readonly Node[] = pattern.elements;
    const place = elements.findIndex((each) => {
      return (
        isBindingElement(each) &&
        each.name !== undefined &&
        bindingIdentifiers(each.name).some((bound) => bound.text === name)
      );
    });
    const element = elements[place];
    if (element === undefined || !isBindingElement(element) || element.name === undefined) {
      break;
    }
    if (element.dotDotDotToken === undefined) {
      keys.push(isObjectBindingPattern(pattern) ? bindingMemberName(element) : String(place));
    } else if (rest === 'unknown' && !isIdentifier(element.name)) {
      keys.push(undefined);
    }
    if (element.initializer !== undefined) {
      defaults.push({ depth: keys.length, value: element.initializer });
    }
    pattern = element.name;
  }
  return {
    defaults: defaults.map(({ depth, value }) => ({ keys: keys.slice(depth), value })),
    keys,
  };
}

/** Named selectors before the first unknown key; later selectors cannot skip that unknown member. */
export function knownKeys(keys: Keys): readonly string[] {
  const named: string[] = [];
  for (const key of keys) {
    if (key === undefined) break;
    named.push(key);
  }
  return named;
}
