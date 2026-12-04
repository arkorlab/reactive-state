import {
  type BindingElement,
  type Identifier,
  isBindingElement,
  isArrayBindingPattern,
  isIdentifier,
  isObjectBindingPattern,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { bindingIdentifiers } from './scope.ts';
import { excludedObjectKeys } from './write-binding-paths.ts';
import { memberName } from './write-member-names.ts';

/** A copied rest shell selects an original child only after its own finite element selector. */
export interface RestReturnSelection {
  readonly path: readonly string[];
  readonly consumed: number;
  readonly argumentOffset: number;
  readonly allArguments: boolean;
  readonly opaque: boolean;
  readonly contained?: true;
}

interface RestPath {
  readonly path: (string | undefined)[];
  consumed: number;
}

/** Original pattern elements, from the returned binding back towards its parameter. */
function bindingElements(parameter: ParameterDeclaration, name: Identifier): BindingElement[] {
  const bound = bindingIdentifiers(parameter.name).find((each) => each.text === name.text);
  const found: BindingElement[] = [];
  if (bound === undefined) return found;
  for (let at: Node = bound; at !== parameter.name; at = at.parent) {
    if (isBindingElement(at)) found.push(at);
  }
  return found;
}

/** Only canonical finite numeric selectors prove an exact original rest argument or array slot. */
function restIndex(key: string | undefined): number | undefined {
  if (key === undefined || !/^(?:0|[1-9]\d*)$/u.test(key)) return undefined;
  const index = Number(key);
  return Number.isSafeInteger(index) ? index : undefined;
}

/** A selector supplied by the caller is consumed once, separately from the helper's own keys. */
type SelectedIndex =
  | { readonly kind: 'index'; readonly index: number }
  | { readonly kind: 'fresh' }
  | { readonly kind: 'opaque' };

function selectedIndex(state: RestPath, selected: readonly string[]): SelectedIndex {
  let key: string | undefined;
  if (state.path.length > 0) key = state.path.shift();
  else {
    if (state.consumed >= selected.length) return { kind: 'fresh' };
    key = selected[state.consumed];
    state.consumed += 1;
  }
  const index = restIndex(key);
  return index === undefined ? { kind: 'opaque' } : { kind: 'index', index };
}

/** Object bindings keep their named key; array bindings keep their original element position. */
function bindingKey(element: BindingElement): string | undefined {
  const pattern = element.parent;
  if (isArrayBindingPattern(pattern)) {
    const index = pattern.elements.indexOf(element);
    return index === -1 ? undefined : String(index);
  }
  if (!isObjectBindingPattern(pattern)) return undefined;
  if (element.propertyName !== undefined) return memberName(element.propertyName);
  return element.name !== undefined && isIdentifier(element.name) ? element.name.text : undefined;
}

/** A selected but unproven rest position conservatively retains possible actual argument origins. */
function opaqueSelection(
  parameter: ParameterDeclaration,
  selected: readonly string[],
  contained = false,
): RestReturnSelection {
  return {
    path: [],
    consumed: selected.length,
    argumentOffset: 0,
    allArguments: parameter.dotDotDotToken !== undefined,
    opaque: true,
    ...(contained && { contained: true as const }),
  };
}

type BindingSelection = 'selected' | 'fresh' | 'opaque' | 'excluded';

/** Each original binding layer either keeps its exact path or preserves the opaque-source fallback. */
function bindingRestPath(
  elements: readonly BindingElement[],
  state: RestPath,
  selected: readonly string[],
): BindingSelection {
  for (const element of elements) {
    if (element.dotDotDotToken === undefined) {
      state.path.unshift(bindingKey(element));
      continue;
    }
    if (isObjectBindingPattern(element.parent)) {
      const member = objectRestMember(element, state, selected);
      if (member !== 'selected') return member;
      continue;
    }
    if (!isArrayBindingPattern(element.parent)) return 'opaque';
    const index = selectedIndex(state, selected);
    if (index.kind !== 'index') return index.kind;
    const original = index.index + element.parent.elements.indexOf(element);
    if (!Number.isSafeInteger(original)) return 'opaque';
    state.path.unshift(String(original));
  }
  return 'selected';
}

function objectRestMember(
  element: BindingElement,
  state: RestPath,
  selected: readonly string[],
): BindingSelection {
  if (state.path.length === 0 && state.consumed >= selected.length) return 'fresh';
  const key = state.path.length === 0 ? selected[state.consumed] : state.path[0];
  const excluded = excludedObjectKeys(element);
  if (key === undefined || excluded === undefined) return 'opaque';
  return excluded.has(key) ? 'excluded' : 'selected';
}

/** Preserve each fresh rest shell while mapping selected children to the original source paths. */
export function restReturnSelection(
  parameter: ParameterDeclaration,
  name: Identifier,
  answer: readonly (string | undefined)[],
  query: { readonly selected: readonly string[]; readonly contents?: boolean },
): RestReturnSelection | undefined {
  const { selected, contents = false } = query;
  const elements = bindingElements(parameter, name);
  const hasArrayRest = elements.some(
    (element) => element.dotDotDotToken !== undefined && !isObjectBindingPattern(element.parent),
  );
  if (!hasArrayRest && parameter.dotDotDotToken === undefined) return undefined;
  const state: RestPath = { path: [...answer], consumed: 0 };
  const binding = bindingRestPath(elements, state, selected);
  if (binding === 'excluded') return undefined;
  if (binding === 'fresh') return contents ? opaqueSelection(parameter, selected, true) : undefined;
  if (binding === 'opaque') return opaqueSelection(parameter, selected);
  const argumentOffset: SelectedIndex =
    parameter.dotDotDotToken === undefined
      ? { kind: 'index', index: 0 }
      : selectedIndex(state, selected);
  if (argumentOffset.kind === 'fresh')
    return contents ? opaqueSelection(parameter, selected, true) : undefined;
  if (argumentOffset.kind === 'opaque' || state.path.includes(undefined))
    return opaqueSelection(parameter, selected);
  return {
    path: state.path as readonly string[],
    consumed: state.consumed,
    argumentOffset: argumentOffset.index,
    allArguments: false,
    opaque: false,
  };
}
