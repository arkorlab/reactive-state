import {
  type BindingName,
  type Expression,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isExpression,
  isIdentifier,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAssignment,
  isSourceFile,
  isSpreadElement,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import {
  definedArgument,
  metadataParameters,
  type MetadataSource,
  type PresentParameterArray,
  omittedArgument,
  parameterSources,
  presentParameterArray,
  selected,
} from './input-bindings.ts';
import { metadataInitializer } from './input-callees.ts';
import { literalPropertyName } from './input-selections.ts';

/** Parameter defaults selected by known argument projections, with unknown projections conservative. */

type Argument = Expression | 'unknown' | undefined;

interface Selection {
  readonly value: Expression | undefined;
  readonly unknown: boolean;
  readonly present?: boolean;
  readonly entries?: readonly Argument[];
  readonly raw?: PresentParameterArray['raw'];
  readonly unknownTail?: boolean;
  readonly unknownMembers?: boolean;
}
interface DefaultOptions {
  /** Exact argument positions of a native invocation that supplies a value of unknown origin. */
  readonly nativeArguments?: readonly Argument[] | undefined;
  readonly unknownFrom?: number | undefined;
  readonly provesMembers?: ((read: Expression, literal: Expression) => boolean) | undefined;
}
interface Reading extends DefaultOptions {
  readonly bindings: MetadataSource['bindings'];
  readonly found: Expression[];
}
const UNKNOWN: Selection = { unknown: true, value: undefined };
const PRESENT: Selection = { present: true, unknown: true, value: undefined };

/** The written parameter or binding default that can execute this projected call site. */
export function parameterDefaultAt(site: Node, owner: Node): Expression | undefined {
  for (let at = site; at !== owner && !isSourceFile(at); at = at.parent) {
    const parent = at.parent;
    if (
      isExpression(at) &&
      (isParameterDeclaration(parent) || isBindingElement(parent)) &&
      parent.initializer === at &&
      inParameters(parent, owner)
    )
      return at;
  }
  return undefined;
}

function inParameters(declaration: Node, owner: Node): boolean {
  let at = declaration;
  while (isBindingElement(at) || isArrayBindingPattern(at) || isObjectBindingPattern(at))
    at = at.parent;
  return isParameterDeclaration(at) && at.parent === owner;
}

/** Selected parameter and pattern defaults, including possible defaults of unknown projections. */
export function metadataDefaults(
  fn: { readonly parameters: readonly ParameterDeclaration[] },
  bindings: MetadataSource['bindings'],
  options: DefaultOptions = {},
): Expression[] {
  const found: Expression[] = [];
  const reading: Reading = { ...options, bindings, found };
  for (const [index, parameter] of metadataParameters(fn).entries()) {
    const selectedValue = withDefault(
      parameterSelection(parameter, index, reading),
      parameter.initializer,
      reading,
    );
    if (!bindingDefaults(parameter.name, selectedValue, reading)) {
      break;
    }
  }
  return found;
}

/** Applicable defaults of a local binding whose initializer supplies the pattern directly. */
export function metadataBindingDefaults(
  binding: BindingName,
  initializer: Expression,
  provesMembers: (value: Expression) => boolean,
): readonly Expression[] {
  if (!hasBindingDefault(binding)) return [];
  const found: Expression[] = [];
  const reading: Reading = { bindings: new Map(), found, provesMembers };
  bindingDefaults(binding, defaultValue(initializer, reading), reading);
  return found;
}

function hasBindingDefault(root: BindingName): boolean {
  const pending = [root];
  for (let binding = pending.pop(); binding !== undefined; binding = pending.pop()) {
    if (isIdentifier(binding)) continue;
    for (const element of binding.elements) {
      if (!isBindingElement(element) || element.name === undefined) continue;
      if (element.initializer !== undefined) return true;
      pending.push(element.name);
    }
  }
  return false;
}

/** A parameter's pre-default selection, keeping present rest and template string arrays. */
function parameterSelection(
  parameter: ParameterDeclaration,
  index: number,
  reading: Reading,
): Selection {
  const { bindings, unknownFrom } = reading;
  const given = reading.nativeArguments;
  if (given !== undefined) {
    if (parameter.dotDotDotToken !== undefined) {
      return { entries: given.slice(index), present: true, unknown: false, value: undefined };
    }
    return argumentSelection(given[index]);
  }
  const array = presentParameterArray(bindings, parameter);
  if (array !== undefined) {
    const { entries: items, raw } = array;
    return {
      entries: items,
      unknownTail: unknownFrom !== undefined,
      present: true,
      raw,
      unknown: false,
      value: undefined,
    };
  }
  if (unknownFrom !== undefined && index >= unknownFrom) return UNKNOWN;
  const actual = bindings.get(parameter);
  if (
    actual === undefined ||
    (parameter.initializer !== undefined && actual === parameter.initializer)
  ) {
    return { unknown: false, value: undefined };
  }
  return defaultValue(actual, reading);
}

/** A pattern's selected fields or entries, stopping before nested nullish destructuring throws. */
function bindingDefaults(binding: BindingName, actual: Selection, reading: Reading): boolean {
  if (isIdentifier(binding)) {
    return true;
  }
  if (nullishSelection(actual, reading)) {
    return false;
  }
  for (const [index, element] of binding.elements.entries()) {
    if (!isBindingElement(element) || element.name === undefined) {
      continue;
    }
    const key = isArrayBindingPattern(binding)
      ? String(index)
      : literalPropertyName(element.propertyName ?? element.name);
    const value =
      element.dotDotDotToken === undefined
        ? selectedDefault(actual, key, reading)
        : restSelection(actual, index, reading);
    if (!bindingDefaults(element.name, withDefault(value, element.initializer, reading), reading)) {
      return false;
    }
  }
  return true;
}

/** A known nullish value throws before its pattern can initialize any binding. */
function nullishSelection(actual: Selection, reading: Reading): boolean {
  if (actual.unknown || actual.entries !== undefined) {
    return false;
  }
  if (actual.value === undefined || omittedArgument(actual.value, reading.bindings)) {
    return true;
  }
  const value = defaultValue(actual.value, reading);
  return !value.unknown && value.value?.kind === SyntaxKind.NullKeyword;
}

/** Whether a selected value is proven defined so its binding fallback cannot run. */
function definedSelection(value: Selection, bindings: MetadataSource['bindings']): boolean {
  if (value.present === true || value.entries !== undefined) {
    return true;
  }
  if (value.unknown) {
    return false;
  }
  return definedArgument(value.value, bindings);
}

/** A missing binding selects its fallback; an unknown selection may execute that fallback too. */
function withDefault(
  value: Selection,
  initializer: Expression | undefined,
  reading: Reading,
): Selection {
  const omitted =
    value.present !== true &&
    value.entries === undefined &&
    !value.unknown &&
    omittedArgument(value.value, reading.bindings);
  if (omitted) {
    if (initializer !== undefined) {
      reading.found.push(initializer);
    }
    return initializer === undefined
      ? { unknown: false, value: undefined }
      : defaultValue(initializer, reading);
  }
  if (initializer === undefined || definedSelection(value, reading.bindings)) {
    return value;
  }
  reading.found.push(initializer);
  return UNKNOWN;
}

/** A known own selection, or a present language-inherited member whose value is not interpreted. */
function selectedDefault(actual: Selection, key: string | undefined, reading: Reading): Selection {
  if (key === undefined || actual.unknown) {
    return UNKNOWN;
  }
  const source = memberSource(actual, reading);
  if (source.unknownMembers === true) return UNKNOWN;
  const { value } = source;
  const array =
    actual.entries ??
    (value !== undefined && isArrayLiteralExpression(value) ? value.elements : undefined);
  if (array !== undefined) {
    return arraySelection(actual, array, key);
  }
  const picked = selected(actual.value, key);
  if (
    value !== undefined &&
    picked.value === undefined &&
    !picked.unknown &&
    Object.hasOwn(Object.prototype, key) &&
    isObjectLiteralExpression(value) &&
    !value.properties.some(
      (property) =>
        isPropertyAssignment(property) && literalPropertyName(property.name) === '__proto__',
    )
  ) {
    return PRESENT;
  }
  return picked;
}

/** A selected binding's container may be known while its mutable members are unproved. */
function memberSource(actual: Selection, reading: Reading): Selection {
  return actual.unknownMembers === true ||
    actual.entries !== undefined ||
    actual.value === undefined
    ? actual
    : defaultValue(actual.value, reading);
}

/** An indexed or inherited property read from a known array or template strings list. */
function arraySelection(actual: Selection, array: readonly Argument[], key: string): Selection {
  if (hasSpreadArgument(array)) {
    return UNKNOWN;
  }
  if (key === 'raw' && actual.raw !== undefined) {
    return { entries: actual.raw, present: true, unknown: false, value: undefined };
  }
  if (
    key === 'length' ||
    Object.hasOwn(Array.prototype, key) ||
    Object.hasOwn(Object.prototype, key)
  ) {
    return PRESENT;
  }
  const index = Number(key);
  const isIndex = String(index) === key && Number.isSafeInteger(index) && index >= 0;
  if (isIndex && index >= array.length && actual.unknownTail === true) return UNKNOWN;
  return argumentSelection(isIndex ? array[index] : undefined);
}

/** A spread can shift later slots in a written list; native argument positions are exact. */
function hasSpreadArgument(entries: readonly Argument[]): boolean {
  return entries.some((entry) => typeof entry === 'object' && isSpreadElement(entry));
}

/** Preserve unknown native values through positional selection. */
function argumentSelection(entry: Argument): Selection {
  if (entry === 'unknown') return UNKNOWN;
  return {
    unknown: false,
    value: entry === undefined || isOmittedExpression(entry) ? undefined : entry,
  };
}

/** Rest arrays retain their known entries for nested patterns without pretending entries are fresh. */
function restSelection(actual: Selection, index: number, reading: Reading): Selection {
  if (actual.unknown) {
    return UNKNOWN;
  }
  const source = memberSource(actual, reading);
  if (source.unknownMembers === true) return UNKNOWN;
  const { value } = source;
  const entries =
    actual.entries ??
    (value !== undefined && isArrayLiteralExpression(value) ? value.elements : undefined);
  return entries === undefined || hasSpreadArgument(entries)
    ? UNKNOWN
    : {
        entries: entries.slice(index),
        unknown: false,
        unknownTail: actual.unknownTail === true,
        value: actual.value,
      };
}

/** An actual value through constant and parameter aliases, leaving fresh rest shapes unknown. */
function defaultValue(node: Expression, { bindings, provesMembers }: Reading): Selection {
  const seen = new Set<Expression>();
  let value = unwrapped(node);
  while (isIdentifier(value)) {
    if (seen.has(value)) {
      return UNKNOWN;
    }
    seen.add(value);
    const parameter = parameterSources(value, { bindings, value });
    if (parameter?.present === true) {
      return PRESENT;
    }
    const only = parameter?.sources?.length === 1 ? parameter.sources[0]?.value : undefined;
    const next = parameter === undefined ? metadataInitializer(value) : only;
    if (next === undefined) {
      return UNKNOWN;
    }
    value = unwrapped(next);
  }
  const unknownMembers =
    provesMembers !== undefined &&
    (isArrayLiteralExpression(value) || isObjectLiteralExpression(value)) &&
    !provesMembers(node, value);
  return { unknown: false, value, unknownMembers };
}
