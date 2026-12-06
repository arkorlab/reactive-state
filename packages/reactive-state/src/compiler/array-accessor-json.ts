import {
  type ArrayLiteralExpression,
  type ArrowFunction,
  type FunctionExpression,
  type MethodDeclaration,
  type CallExpression,
  type Expression,
  type GetAccessorDeclaration,
  isArrayLiteralExpression,
  isArrowFunction,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isSetAccessorDeclaration,
  isMethodDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  type ObjectLiteralExpression,
  type ObjectLiteralElementLike,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { framedJsonKeys } from './framed-json-keys.ts';
import { jsonToJSON, jsonValueSource, type JsonValueSource } from './framed-json-values.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedLiteralPrototypes } from './framed-object-members.ts';
import { metadataInitializer } from './input-callees.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import type { Resolve } from './numbers.ts';
import { enumerationKey } from './throw-keys.ts';

/** Native serialization retains possible original getter executions in written literal graphs. */

const STRINGIFY_NAME = 'JSON.stringify';
const STRINGIFY: ReadonlySet<string> = new Set([STRINGIFY_NAME]);
const CALLBACKS: ReadonlySet<string> = new Set(['JSON.parse', STRINGIFY_NAME]);
const ARGUMENTS = { bound: 3 } as const;
const resolve: Resolve = (name) => metadataInitializer(name);
type OwnGetters = (value: Expression) => readonly GetAccessorDeclaration[];

/** Original getter and synchronous-call body roots selected by native serialization. */
export type JsonInvocationRoot =
  | GetAccessorDeclaration
  | MethodDeclaration
  | FunctionExpression
  | ArrowFunction;

interface JsonInput {
  readonly values: readonly Expression[];
  readonly names: readonly string[] | undefined;
}

interface JsonReading {
  readonly value: Expression;
  readonly toJSON: boolean;
}

interface JsonTraversal {
  readonly call: CallExpression;
  readonly names: readonly string[] | undefined;
  readonly ownGetters: OwnGetters;
  readonly found: Set<JsonInvocationRoot>;
  readonly pending: JsonReading[];
}

/** Selected JSON getters stay incomplete at the invocation, without general getter-result flow. */
export function accessorJsonGetters(
  call: CallExpression,
  ownGetters: OwnGetters,
): readonly JsonInvocationRoot[] {
  const input = jsonInput(call);
  if (input === undefined) return [];
  const found = new Set<JsonInvocationRoot>();
  const pending: JsonReading[] = input.values.map((value) => ({ value, toJSON: true }));
  const context = { call, names: input.names, ownGetters, found, pending };
  const seen = new Map<Expression, Set<boolean>>();
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const source = jsonValueSource(at.value);
    const states = seen.get(source.value) ?? new Set<boolean>();
    if (states.has(at.toJSON)) continue;
    states.add(at.toJSON);
    seen.set(source.value, states);
    visitJsonValue(at, source, context);
  }
  return [...found];
}

/** Native replacers and revivers retain their original callback slot beside serialization reads. */
export function accessorJsonCallbacks(call: CallExpression): readonly Expression[] {
  const native = framedNativeArguments(call, CALLBACKS);
  if (native !== undefined && !native.constructed && native.args !== undefined)
    return nativeArgumentAt(call, native.args, 1);
  const bound = boundCallOf(call);
  if (
    bound === undefined ||
    !CALLBACKS.has(nativeCallableSource(bound.source).path?.join('.') ?? '')
  )
    return [];
  const { binding } = bound;
  const captured = framedArgumentPrefix(binding, binding.arguments, ARGUMENTS.bound);
  if (captured.unknown || (captured.alternatives?.length ?? 0) > 0)
    return [
      ...nativeArgumentAt(binding, binding.arguments, 2),
      ...nativeArgumentAt(call, call.arguments, 0),
      ...nativeArgumentAt(call, call.arguments, 1),
    ];
  const values = captured.values.slice(1);
  if (values.length > 1) return nativeArgumentAt(binding, binding.arguments, 2);
  const index = values.length === 0 ? 1 : 0;
  return nativeArgumentAt(call, call.arguments, index);
}

/** Arrays serialize their elements; objects read only the selected original string fields. */
function visitJsonValue(at: JsonReading, source: JsonValueSource, context: JsonTraversal): void {
  if (at.toJSON && jsonReplacement(at, source, context)) return;
  const { value } = source;
  if (isArrayLiteralExpression(value)) {
    for (const element of arrayValues(value))
      context.pending.push({ value: element, toJSON: true });
    return;
  }
  if (!isObjectLiteralExpression(value)) return;
  for (const getter of objectGetters(value, context.names, context.ownGetters))
    context.found.add(getter);
  for (const member of objectValues(value, context.names))
    context.pending.push({ value: member, toJSON: true });
}

/** The initial toJSON Get runs even with an empty property list; known replacements change the receiver. */
function jsonReplacement(
  at: JsonReading,
  source: JsonValueSource,
  context: JsonTraversal,
): boolean {
  if (isObjectLiteralExpression(source.value)) {
    for (const getter of objectGetters(source.value, ['toJSON'], context.ownGetters))
      context.found.add(getter);
    for (const hook of objectToJSONBodies(source.value)) context.found.add(hook);
  }
  const transformed = jsonToJSON(at.value, source, context.call);
  if (transformed === undefined || transformed === null) return false;
  context.pending.push(...transformed.map((value) => ({ value, toJSON: false })));
  return true;
}

/** A selected source-written toJSON body runs at the native call, even with no listed keys. */
function objectToJSONBodies(object: ObjectLiteralExpression): readonly JsonInvocationRoot[] {
  return selectedObjects(object, ['toJSON']).flatMap((selected) =>
    selected.names?.includes('toJSON') === true ? ownToJSONBodies(selected.object) : [],
  );
}

/** Final literal fields retain direct callable bodies; accessor-returned values stay opaque. */
function ownToJSONBodies(object: ObjectLiteralExpression): readonly JsonInvocationRoot[] {
  const pending = [...object.properties];
  const spreads = new Set([object]);
  for (let property = pending.pop(); property !== undefined; property = pending.pop()) {
    if (isSpreadAssignment(property)) {
      const value = jsonValueSource(property.expression).value;
      if (isObjectLiteralExpression(value) && !spreads.has(value)) {
        spreads.add(value);
        pending.push(...value.properties);
      }
      continue;
    }
    if (literalPrototype(property) || enumerationKey(property.name, resolve) !== 'toJSON') continue;
    return directToJSONBody(property);
  }
  return [];
}

/** Direct literal callable fields execute their bodies; creating a generator runs none of it. */
function directToJSONBody(property: ObjectLiteralElementLike): readonly JsonInvocationRoot[] {
  if (isMethodDeclaration(property)) return property.asteriskToken === undefined ? [property] : [];
  if (isPropertyAssignment(property)) return jsonCallableBody(property.initializer);
  return isShorthandPropertyAssignment(property) && isIdentifier(property.name)
    ? jsonCallableBody(property.name)
    : [];
}

/** Const aliases of a callable retain the same invocation body. */
function jsonCallableBody(expression: Expression): readonly JsonInvocationRoot[] {
  const { value } = jsonValueSource(expression);
  if (isArrowFunction(value)) return [value];
  return isFunctionExpression(value) && value.asteriskToken === undefined ? [value] : [];
}

/** Fixed native wrappers preserve the consumed value and invocation-time property-list proof. */
function jsonInput(call: CallExpression): JsonInput | undefined {
  const native = framedNativeArguments(call, STRINGIFY);
  if (native !== undefined && !native.constructed && native.args !== undefined)
    return {
      values: nativeArgumentAt(call, native.args, 0),
      names: argumentNames(call, native.args, 1),
    };
  const bound = boundCallOf(call);
  if (bound === undefined || nativeCallableSource(bound.source).path?.join('.') !== STRINGIFY_NAME)
    return undefined;
  const { binding } = bound;
  const captured = framedArgumentPrefix(binding, binding.arguments, ARGUMENTS.bound);
  if (captured.unknown || (captured.alternatives?.length ?? 0) > 0)
    return {
      values: [
        ...nativeArgumentAt(binding, binding.arguments, 1),
        ...nativeArgumentAt(call, call.arguments, 0),
      ],
      names: undefined,
    };
  const values = captured.values.slice(1);
  const replacer = values[1];
  const replacerIndex = values.length > 0 ? 0 : 1;
  return {
    values:
      values[0] === undefined
        ? nativeArgumentAt(call, call.arguments, 0)
        : nativeArgumentAt(binding, binding.arguments, 1),
    names:
      replacer === undefined
        ? argumentNames(call, call.arguments, replacerIndex)
        : capturedNames(replacer),
  };
}

/** Only a closed actual argument prefix supplies an exact replacer-array selection. */
function argumentNames(
  call: CallExpression,
  args: readonly Expression[],
  index: number,
): readonly string[] | undefined {
  const prefix = framedArgumentPrefix(call, args, index + 1);
  const replacer = prefix.values[index];
  return replacer === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
    ? undefined
    : framedJsonKeys(replacer, { call, args });
}

/** A captured list alias may change before invocation; only an inline array adds exact keys. */
function capturedNames(replacer: Expression): readonly string[] | undefined {
  return isArrayLiteralExpression(unwrapped(replacer)) ? framedJsonKeys(replacer) : undefined;
}

/** Listed Get operations may reach literal prototypes; default enumeration reads own fields only. */
function objectGetters(
  object: ObjectLiteralExpression,
  names: readonly string[] | undefined,
  ownGetters: OwnGetters,
): readonly GetAccessorDeclaration[] {
  const found: GetAccessorDeclaration[] = [];
  for (const selected of selectedObjects(object, names))
    for (const getter of ownGetters(selected.object))
      if (selectedKey(enumerationKey(getter.name, resolve), selected.names)) found.push(getter);
  return found;
}

interface SelectedObject {
  readonly object: ObjectLiteralExpression;
  readonly names: readonly string[] | undefined;
}

/** A definite own descriptor shadows the same listed prototype key, including setter-only fields. */
function selectedObjects(
  object: ObjectLiteralExpression,
  names: readonly string[] | undefined,
): readonly SelectedObject[] {
  const pending: SelectedObject[] = [{ object, names }];
  const found: SelectedObject[] = [];
  const seen = new Set<ObjectLiteralExpression>();
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (seen.has(at.object)) continue;
    seen.add(at.object);
    found.push(at);
    pending.push(...inheritedObjects(at));
  }
  return found;
}

/** Ordinary enumeration has no inherited reads; listed keys retain only unshadowed literal prototypes. */
function inheritedObjects(at: SelectedObject): readonly SelectedObject[] {
  if (at.names === undefined) return [];
  const own = definiteOwnKeys(at.object);
  const names = at.names.filter((name) => !own.has(name));
  if (names.length === 0) return [];
  const found: SelectedObject[] = [];
  for (const prototype of framedLiteralPrototypes(at.object)) {
    const value = jsonValueSource(prototype).value;
    if (isObjectLiteralExpression(value)) found.push({ object: value, names });
  }
  return found;
}

/** Direct fields and closed literal copies retain definite own prototype-shadow keys. */
function definiteOwnKeys(object: ObjectLiteralExpression): ReadonlySet<string> {
  const own = new Set<string>();
  for (const property of object.properties) {
    if (isSpreadAssignment(property)) {
      addCopiedOwnKeys(property.expression, own);
      continue;
    }
    if (literalPrototype(property)) continue;
    const name = enumerationKey(property.name, resolve);
    if (name !== undefined && name !== null) own.add(name);
  }
  return own;
}

/** An inline literal data copy retains definite own fields that shadow earlier descriptors. */
export function addCopiedOwnKeys(expression: Expression, keys: Set<string>): void {
  const pending = [expression];
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    const value = unwrapped(source);
    if (isArrayLiteralExpression(value)) addArrayCopyKeys(value, keys);
    else addObjectCopyKeys(value, keys, pending);
  }
}

/** Only present array elements before the first unproven spread have fixed own indices. */
function addArrayCopyKeys(array: ArrayLiteralExpression, keys: Set<string>): void {
  for (const [index, element] of array.elements.entries()) {
    if (isSpreadElement(element)) return;
    if (!isOmittedExpression(element)) keys.add(String(index));
  }
}

/** Closed literal own fields are definite, and copies contribute the keys of their sources. */
function addObjectCopyKeys(value: Expression, keys: Set<string>, pending: Expression[]): void {
  const object = quietCopySource(value);
  if (object === undefined) return;
  for (const property of object.properties) {
    if (isSpreadAssignment(property)) {
      pending.push(property.expression);
      continue;
    }
    if (literalPrototype(property)) continue;
    const name = enumerationKey(property.name, resolve);
    if (name !== undefined && name !== null) keys.add(name);
  }
}

/** Copying an original accessor may delete another field before its own descriptor is read. */
function quietCopySource(expression: Expression): ObjectLiteralExpression | undefined {
  const value = unwrapped(expression);
  return isObjectLiteralExpression(value) &&
    !value.properties.some(
      (property) => isGetAccessorDeclaration(property) || isSetAccessorDeclaration(property),
    )
    ? value
    : undefined;
}

/** Literal data values descend only through selected string fields and their final own descriptors. */
function objectValues(
  object: ObjectLiteralExpression,
  names: readonly string[] | undefined,
): readonly Expression[] {
  return selectedObjects(object, names).flatMap((selected) =>
    ownDataValues(selected.object, selected.names),
  );
}

interface DataSelection {
  readonly pending: ObjectLiteralElementLike[];
  readonly seen: Set<string>;
  readonly spreads: Set<ObjectLiteralExpression>;
  readonly names: readonly string[] | undefined;
  readonly found: Expression[];
}

/** A later getter or setter shadows prior data, while uncertain fields preserve possible values. */
function ownDataValues(
  object: ObjectLiteralExpression,
  names: readonly string[] | undefined,
): readonly Expression[] {
  const found: Expression[] = [];
  const pending = [...object.properties];
  const seen = new Set<string>();
  const spreads = new Set([object]);
  const selection = { pending, seen, spreads, names, found };
  for (let property = pending.pop(); property !== undefined; property = pending.pop()) {
    if (isSpreadAssignment(property)) {
      copiedFields(property.expression, selection);
      continue;
    }
    if (literalPrototype(property)) continue;
    const name = enumerationKey(property.name, resolve);
    if (name === null || seenDataKey(name, seen)) continue;
    if (name !== undefined) seen.add(name);
    if (!selectedKey(name, names)) continue;
    if (isPropertyAssignment(property)) found.push(property.initializer);
    else if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
      found.push(property.name);
  }
  return found;
}

/** A known string field already selected by a later descriptor has no earlier data candidate. */
function seenDataKey(name: string | undefined, seen: ReadonlySet<string>): boolean {
  return name !== undefined && seen.has(name);
}

/** A literal object spread copies data values without making its original accessors JSON getters. */
function copiedFields(expression: Expression, selection: DataSelection): void {
  const value = jsonValueSource(expression).value;
  if (isObjectLiteralExpression(value) && !selection.spreads.has(value)) {
    selection.spreads.add(value);
    selection.pending.push(...value.properties);
  } else if (isArrayLiteralExpression(value)) {
    selection.found.push(...copiedArrayValues(value, selection));
  }
}

/** Closed array copies preserve their fixed string indices; opaque iterator positions add no keys. */
function copiedArrayValues(
  array: ArrayLiteralExpression,
  selection: DataSelection,
): readonly Expression[] {
  if (array.elements.some((element) => isSpreadElement(element))) return [];
  const found: Expression[] = [];
  for (const [index, element] of array.elements.entries()) {
    const name = String(index);
    if (isOmittedExpression(element) || selection.seen.has(name)) continue;
    selection.seen.add(name);
    if (selectedKey(name, selection.names)) found.push(element);
  }
  return found;
}

/** Only a spread of a written ordinary array flattens; ordinary nested arrays remain JSON values. */
function arrayValues(array: ArrayLiteralExpression): readonly Expression[] {
  const pending = [...array.elements];
  const seen = new Set([array]);
  const found: Expression[] = [];
  for (let element = pending.pop(); element !== undefined; element = pending.pop()) {
    if (isOmittedExpression(element)) continue;
    if (!isSpreadElement(element)) {
      found.push(element);
      continue;
    }
    const value = jsonValueSource(element.expression).value;
    if (!isArrayLiteralExpression(value) || seen.has(value)) continue;
    seen.add(value);
    pending.push(...value.elements);
  }
  return found;
}

/** The prototype predicate answers a boolean without excluding unrelated property assignments. */
function literalPrototype(property: ObjectLiteralElementLike): boolean {
  return isPrototypeEntry(property);
}

/** Known property lists exclude unrelated strings and all native JSON paths exclude symbol keys. */
function selectedKey(
  name: string | null | undefined,
  names: readonly string[] | undefined,
): boolean {
  if (name === null || names?.length === 0) return false;
  return name === undefined || names === undefined || names.includes(name);
}
