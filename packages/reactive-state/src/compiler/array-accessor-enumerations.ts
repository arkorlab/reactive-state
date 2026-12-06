import {
  type CallExpression,
  type Expression,
  type GetAccessorDeclaration,
  type ObjectLiteralExpression,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isSpreadAssignment,
} from 'typescript/ast';

import {
  accessorJsonGetters,
  addCopiedOwnKeys,
  type JsonInvocationRoot,
} from './array-accessor-json.ts';
import { nestedCloneValueGetters } from './array-clone-value-getters.ts';
import { boundCallOf, type BoundCall } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedLiteralPrototypes } from './framed-object-members.ts';
import { framedRecordOrigin } from './framed-record-origins.ts';
import { metadataInitializer } from './input-callees.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { constantValue, type Resolve } from './numbers.ts';
import { enumerationKey } from './throw-keys.ts';
import { writtenOf } from './throw-shapes.ts';
import { isSymbolWritten } from './throw-symbols.ts';

const resolve: Resolve = (name) => metadataInitializer(name);

const ARGUMENTS = { reflected: 3 } as const;

const ENUMERATING: ReadonlySet<string> = new Set([
  'Object.entries',
  'Object.values',
  'structuredClone',
]);
const CLONE: ReadonlySet<string> = new Set(['structuredClone']);
const REFLECT_GET: ReadonlySet<string> = new Set(['Reflect.get']);
const GETTERS = new WeakMap<CallExpression, readonly JsonInvocationRoot[]>();

/** Reached native value reads add possible original literal getter bodies, never completion. */
export function accessorEnumerationGetters(call: CallExpression): readonly JsonInvocationRoot[] {
  const prior = GETTERS.get(call);
  if (prior !== undefined) return prior;
  const found = [
    ...enumerationSources(call).flatMap((expression) => possibleOwnGetters(expression)),
    ...nestedCloneValueGetters(cloneSources(call), resolve, possibleOwnGetters),
    ...assignmentSources(call).flatMap((expression) => possibleAssignmentGetters(expression)),
    ...reflectedGetters(call),
    ...accessorJsonGetters(call, possibleOwnGetters),
  ];
  GETTERS.set(call, found);
  return found;
}

/** Native call/apply frames and an invoked bind preserve the fixed source argument. */
function enumerationSources(call: CallExpression): readonly Expression[] {
  if (nativeEnumeration(call.expression)) return nativeArgumentAt(call, call.arguments, 0);
  const bound = boundCallOf(call);
  return bound !== undefined && nativeEnumeration(bound.source)
    ? boundSource(call, bound.binding)
    : wrappedSources(call);
}

/** Native clone frames supply the original recursively cloned value, never an Object.values result. */
function cloneSources(call: CallExpression): readonly Expression[] {
  const native = framedNativeArguments(call, CLONE);
  if (native !== undefined && !native.constructed && native.args !== undefined)
    return nativeArgumentAt(call, native.args, 0);
  const bound = boundCallOf(call);
  return bound !== undefined &&
    nativeCallableSource(bound.source).path?.join('.') === 'structuredClone'
    ? boundSource(call, bound.binding)
    : [];
}

/** The captured source precedes unread later bind arguments; absent capture uses the invocation. */
function boundSource(call: CallExpression, binding: CallExpression): readonly Expression[] {
  const prefix = framedArgumentPrefix(binding, binding.arguments, 2);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
    ? []
    : nativeArgumentAt(call, [...prefix.values.slice(1), ...call.arguments], 0);
}

/** Selected aliases retain their native target through fixed call/apply or Reflect argument slots. */
function wrappedSources(call: CallExpression): readonly Expression[] {
  const callee = unwrapped(call.expression);
  if (nativeCallableSource(callee).path?.join('.') === 'Reflect.apply')
    return reflectedSource(call);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  if (!nativeEnumeration(callee.expression)) return [];
  const method = frameMemberName(callee);
  if (method !== 'call' && method !== 'apply') return [];
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return [];
  return method === 'call'
    ? nativeArgumentAt(call, prefix.values.slice(1), 0)
    : appliedSource(call, prefix.values[1]);
}

/** Reflect consumes three positions; later argument evaluation cannot move those fixed slots. */
function reflectedSource(call: CallExpression): readonly Expression[] {
  const prefix = framedArgumentPrefix(call, call.arguments, ARGUMENTS.reflected);
  const [target, , list] = prefix.values;
  return target === undefined ||
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0 ||
    !nativeEnumeration(target)
    ? []
    : appliedSource(call, list);
}

/** An unchanged apply tuple supplies the consumed source, without reading unused later slots. */
function appliedSource(call: CallExpression, list: Expression | undefined): readonly Expression[] {
  const given = list === undefined ? undefined : framedAppliedArguments(call, list);
  return given === undefined ? [] : nativeArgumentAt(call, given, 0);
}

/** Immutable whole/selected aliases retain only the closed native own-value read identities. */
function nativeEnumeration(expression: Expression): boolean {
  return ENUMERATING.has(nativeCallableSource(expression).path?.join('.') ?? '');
}

/** Native Reflect.get selects possible original getter bodies without proving callback completion. */
function reflectedGetters(call: CallExpression): readonly GetAccessorDeclaration[] {
  const native = framedNativeArguments(call, REFLECT_GET);
  if (native !== undefined && !native.constructed && native.args !== undefined)
    return selectedGetters(
      nativeArgumentAt(call, native.args, 0),
      nativeArgumentAt(call, native.args, 1),
      call,
    );
  const bound = boundCallOf(call);
  if (bound === undefined || nativeCallableSource(bound.source).path?.join('.') !== 'Reflect.get')
    return [];
  return selectedGetters(boundGetArgument(call, bound, 0), boundGetArgument(call, bound, 1), call);
}

/** Known keys exclude unrelated getters; uncertain keys retain unshadowed literal prototype candidates. */
function selectedGetters(
  targets: readonly Expression[],
  keys: readonly Expression[],
  call: CallExpression,
): readonly GetAccessorDeclaration[] {
  if (keys.length === 0) return [];
  const symbols = keys.some((key) => isSymbolWritten(key, resolve));
  const names = keys
    .filter((key) => !isSymbolWritten(key, resolve))
    .map((key) => constantValue(key, resolve));
  const uncertain = names.includes(undefined);
  const known = new Set(names.map(String));
  return targets.flatMap((target) => {
    return possibleReflectedGetters(target, known, symbols || uncertain, call).filter((getter) => {
      const name = enumerationKey(getter.name, resolve);
      if (name === null) return symbols || uncertain;
      return uncertain || name === undefined || known.has(name);
    });
  });
}

interface ReflectedObject {
  readonly value: Expression;
  readonly shadowed: ReadonlySet<string>;
}

/** Reflected Get may invoke unshadowed original getters along finite written literal prototypes. */
function possibleReflectedGetters(
  expression: Expression,
  names: ReadonlySet<string>,
  anyKey: boolean,
  call: CallExpression,
): readonly GetAccessorDeclaration[] {
  const pending: ReflectedObject[] = [{ value: expression, shadowed: new Set() }];
  const seen = new Map<ObjectLiteralExpression, Set<string>>();
  const getters = new Set<GetAccessorDeclaration>();
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (!anyKey && [...names].every((name) => at.shadowed.has(name))) continue;
    const object = writtenOf(at.value, resolve);
    if (!isObjectLiteralExpression(object)) continue;
    const key = JSON.stringify(
      [...at.shadowed].toSorted((left, right) => left.localeCompare(right)),
    );
    const states = seen.get(object) ?? new Set<string>();
    if (states.has(key)) continue;
    states.add(key);
    seen.set(object, states);
    for (const getter of possibleAssignmentGetters(object)) {
      const name = enumerationKey(getter.name, resolve);
      if (typeof name !== 'string' || !at.shadowed.has(name)) getters.add(getter);
    }
    pending.push(...reflectedPrototypeObjects(at, object, call));
  }
  return [...getters];
}

/** Prototype candidates preserve their original order and the actual-call unchanged-owner guard. */
function reflectedPrototypeObjects(
  at: ReflectedObject,
  object: ObjectLiteralExpression,
  call: CallExpression,
): readonly ReflectedObject[] {
  const prototypes = framedLiteralPrototypes(object);
  if (prototypes.length === 0) return [];
  const shadowed = new Set(at.shadowed);
  const origin = framedRecordOrigin(at.value, call);
  if (origin?.unchanged === true && origin.record === object)
    for (const name of reflectedOwnKeys(object)) shadowed.add(name);
  return prototypes.map((value) => ({ value, shadowed }));
}

/** Known own string descriptors block prototype lookup, including quiet inline literal data copies. */
function reflectedOwnKeys(object: ObjectLiteralExpression): ReadonlySet<string> {
  const names = new Set<string>();
  const pending = [...object.properties];
  const seen = new Set([object]);
  for (let property = pending.pop(); property !== undefined; property = pending.pop()) {
    if (isSpreadAssignment(property)) {
      const spread = quietReflectedCopy(property.expression);
      if (spread !== undefined && !seen.has(spread)) {
        seen.add(spread);
        pending.push(...spread.properties);
      }
      continue;
    }
    if (isPrototypeEntry(property)) continue;
    const name = enumerationKey(property.name, resolve);
    if (typeof name === 'string') names.add(name);
  }
  return names;
}

/** A copied accessor could delete another own field before that field is copied as data. */
function quietReflectedCopy(expression: Expression): ObjectLiteralExpression | undefined {
  const value = unwrapped(expression);
  return isObjectLiteralExpression(value) &&
    !value.properties.some(
      (property) => isGetAccessorDeclaration(property) || isSetAccessorDeclaration(property),
    )
    ? value
    : undefined;
}

/** Captured native positions use their bind call; supplied positions keep the actual invocation. */
function boundGetArgument(
  call: CallExpression,
  bound: BoundCall,
  index: number,
): readonly Expression[] {
  const { binding } = bound;
  const captured = nativeArgumentAt(binding, binding.arguments, index + 1);
  const prefix = framedArgumentPrefix(binding, binding.arguments, index + 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) {
    const supplied: Expression[] = [];
    for (let slot = 0; slot <= index; slot += 1)
      supplied.push(...nativeArgumentAt(call, call.arguments, slot));
    return [...captured, ...supplied];
  }
  const count = prefix.values.slice(1).length;
  return count > index ? captured : nativeArgumentAt(call, call.arguments, index - count);
}

/** Native Object.assign reads source getters after its target, through fixed native wrappers. */
function assignmentSources(call: CallExpression): readonly Expression[] {
  if (nativeAssignment(call.expression)) return assignmentArguments(call, call.arguments, 1);
  const bound = boundCallOf(call);
  if (bound !== undefined && nativeAssignment(bound.source)) {
    const captured = framedArgumentPrefix(bound.binding, bound.binding.arguments, 2);
    const hasTarget =
      captured.unknown ||
      (captured.alternatives?.length ?? 0) > 0 ||
      captured.values[1] !== undefined;
    return [
      ...assignmentArguments(bound.binding, bound.binding.arguments, 2),
      ...assignmentArguments(call, call.arguments, hasTarget ? 0 : 1),
    ];
  }
  return wrappedAssignmentSources(call);
}

/** The native target is omitted; all later known source arguments remain possible getter owners. */
function assignmentArguments(
  call: CallExpression,
  given: readonly Expression[],
  skip: number,
): readonly Expression[] {
  const sources: Expression[] = [];
  let remaining = skip;
  for (const argument of given) {
    const prefix = framedArgumentPrefix(call, [argument], Infinity);
    for (const value of prefix.values) {
      if (remaining > 0) {
        remaining -= 1;
        continue;
      }
      sources.push(value);
    }
    if (prefix.unknown) {
      sources.push(...(prefix.alternatives ?? []));
      remaining = 0;
    }
  }
  return sources;
}

/** Known call receivers and fixed apply tuples retain only the native assignment's sources. */
function wrappedAssignmentSources(call: CallExpression): readonly Expression[] {
  const callee = unwrapped(call.expression);
  if (nativeCallableSource(callee).path?.join('.') === 'Reflect.apply')
    return reflectedAssignmentSources(call);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  if (!nativeAssignment(callee.expression)) return [];
  const method = frameMemberName(callee);
  if (method === 'call') return assignmentArguments(call, call.arguments, 2);
  if (method !== 'apply') return [];
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
    ? []
    : appliedAssignmentSources(call, prefix.values[1]);
}

/** Reflect's three fixed positions select the native target and its supplied argument tuple. */
function reflectedAssignmentSources(call: CallExpression): readonly Expression[] {
  const prefix = framedArgumentPrefix(call, call.arguments, ARGUMENTS.reflected);
  const [target, , list] = prefix.values;
  return target === undefined ||
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0 ||
    !nativeAssignment(target)
    ? []
    : appliedAssignmentSources(call, list);
}

/** An existing fixed apply-list proof supplies every source position after the assignment target. */
function appliedAssignmentSources(
  call: CallExpression,
  list: Expression | undefined,
): readonly Expression[] {
  const given = list === undefined ? undefined : framedAppliedArguments(call, list);
  return given === undefined ? [] : assignmentArguments(call, given, 1);
}

/** Only immutable aliases of the closed native assignment callable add this positive execution. */
function nativeAssignment(expression: Expression): boolean {
  return nativeCallableSource(expression).path?.join('.') === 'Object.assign';
}

/** Assignment includes own symbols beside the existing string-key candidates, without symbol removal proof. */
function possibleAssignmentGetters(expression: Expression): readonly GetAccessorDeclaration[] {
  const object = writtenOf(expression, resolve);
  if (!isObjectLiteralExpression(object)) return [];
  const symbols = object.properties.filter(
    (property): property is GetAccessorDeclaration =>
      isGetAccessorDeclaration(property) && enumerationKey(property.name, resolve) === null,
  );
  return [...possibleOwnGetters(expression), ...symbols];
}

/** Known later data replaces a getter; setters preserve it, symbols and prototype entries are omitted. */
function possibleOwnGetters(expression: Expression): readonly GetAccessorDeclaration[] {
  const object = writtenOf(expression, resolve);
  if (!isObjectLiteralExpression(object)) return [];
  const seen = new Set<string>();
  const getters: GetAccessorDeclaration[] = [];
  for (const property of object.properties.toReversed()) {
    if (isSpreadAssignment(property)) {
      addCopiedOwnKeys(property.expression, seen);
      continue;
    }
    if (isPrototypeEntry(property)) continue;
    const key = enumerationKey(property.name, resolve);
    if (key === null || (key !== undefined && seen.has(key)) || isSetAccessorDeclaration(property))
      continue;
    if (key !== undefined) seen.add(key);
    if (isGetAccessorDeclaration(property)) getters.push(property);
  }
  return getters;
}
