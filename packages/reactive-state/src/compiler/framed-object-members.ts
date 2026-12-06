import {
  type Expression,
  type MethodDeclaration,
  isMethodDeclaration,
  isComputedPropertyName,
  isCallExpression,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  type ObjectLiteralExpression,
  type PropertyName,
  type SpreadAssignment,
  SyntaxKind,
} from 'typescript/ast';

import { answersLater, returnedBy } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { nullPrototype } from './exported-prototypes.ts';
import type { AssignedFrameSource } from './framed-assignment-patterns.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedEntriesCall, framedEntryValues } from './framed-entry-values.ts';
import { framedMemberAdmitted } from './framed-error-admission.ts';
import { framedFactoryReturns } from './framed-factory-returns.ts';
import { framedArgumentPrefix, framedKeyNames, framedPossibleArguments } from './framed-keys.ts';
import { isPrimitiveNonObjectLeaf } from './primitive-assign-sources.ts';

/** Source-written literal property selections retain their possible Error values. */
export function framedObjectMember(
  node: Expression,
  keys: readonly string[],
  error: (value: Expression, path: readonly string[]) => boolean,
): boolean {
  return (
    framedObjectSources(node, keys)?.some(
      (each) => unreadEntries(each) || error(each.value, each.keys),
    ) === true
  );
}

/**
 * A native `Object.fromEntries` whose input no reader reads holds at a selected key a value of its
 * declared type, which may be an Error where that type admits one at the keys read on
 * (`framedMemberAdmitted`).
 */
function unreadEntries(source: AssignedFrameSource): boolean {
  const value = unwrapped(source.value);
  return (
    framedEntriesCall(value) &&
    source.keys.length > 0 &&
    framedMemberAdmitted(value.typeArguments?.[0], source.keys.slice(1))
  );
}

/**
 * Direct literal selections retain their original values and remaining written member paths. A value
 * read by a path is read once, however many ways reach it: a key may select a prototype and what it
 * holds both, so a chain of prototypes is met by a number of paths that grows as a power of two.
 */
export function framedObjectSources(
  node: Expression,
  keys: readonly string[],
  methods?: Set<MethodDeclaration>,
): readonly AssignedFrameSource[] | undefined {
  return walkedSources(node, keys, undefined, methods);
}

/**
 * The sources of `framedObjectSources`, and beside them each result of an assign with sources the
 * compile cannot read that the walk meets inside the object (`framedUnreadAssign`), as written, with
 * the type it is asserted to: what such a result holds is what its type says, which a reader that asks
 * the type its value is written as keeps. The object itself is the reader's own to keep.
 */
export function framedTypedObjectSources(
  node: Expression,
  keys: readonly string[],
): readonly AssignedFrameSource[] | undefined {
  const typed: AssignedFrameSource[] = [];
  const sources = walkedSources(node, keys, typed);
  return sources === undefined ? undefined : [...sources, ...typed];
}

function walkedSources(
  node: Expression,
  keys: readonly string[],
  typed: AssignedFrameSource[] | undefined,
  methods?: Set<MethodDeclaration>,
): readonly AssignedFrameSource[] | undefined {
  const root = literalReceiver(node, keys);
  if (root === undefined) return undefined;
  const pending: AssignedFrameSource[] = [root];
  const found: AssignedFrameSource[] = [];
  const read = new Map<Expression, Set<string>>();
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const value = unwrapped(at.value);
    const path = JSON.stringify(at.keys);
    const paths = read.get(value) ?? new Set<string>();
    if (paths.has(path)) continue;
    read.set(value, paths.add(path));
    if (typed !== undefined && at !== root && framedUnreadAssign(value)) typed.push(at);
    const key = at.keys[0];
    if (key === undefined) {
      found.push(at);
      continue;
    }
    const entries = selectedEntries(value, key, at.keys.length === 1 ? methods : undefined);
    if (entries === undefined) {
      found.push(at);
      continue;
    }
    for (const each of entries) {
      pending.push({ value: each.value, keys: [...each.keys, ...at.keys.slice(1)] });
    }
  }
  return found;
}

/**
 * Whether an expression, or a member of it, is the result of a native assign into a fresh empty
 * target whose sources include what the compile cannot read, a spread or a list a call may have
 * changed (`assignedSources`). What it may hold there is only what its type says, so a reader that
 * would read the type its result is written as keeps that beside `framedObjectSources`.
 */
export function framedUnreadAssign(node: Expression): boolean {
  let value = unwrapped(node);
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value))
    value = unwrapped(value.expression);
  return (assignedSources(value)?.possible.length ?? 0) > 0;
}

/** Direct literal receivers preserve their written path without guessing mutable holder fields. */
function literalReceiver(
  node: Expression,
  keys: readonly string[],
): AssignedFrameSource | undefined {
  let value = unwrapped(node);
  let path = keys;
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = frameMemberName(value);
    if (key === undefined) return undefined;
    path = [key, ...path];
    value = unwrapped(value.expression);
  }
  return (isObjectLiteralExpression(value) ||
    assignedSources(value) !== undefined ||
    framedEntriesCall(value)) &&
    path.length > 0
    ? { value, keys: path }
    : undefined;
}

/** Ordered native copies keep a definite later field and retain opaque possible source fields. */
function selectedEntries(
  value: Expression,
  key: string,
  methods: Set<MethodDeclaration> | undefined,
): readonly AssignedFrameSource[] | undefined {
  if (isObjectLiteralExpression(value)) {
    const own = ownEntries(value, key, methods !== undefined);
    retainMethods(methods, own.methods);
    return own.own ? own.values : [...own.values, ...inheritedEntries(value, key)];
  }
  const entries = framedEntryValues(value, key);
  if (entries !== undefined) return entries;
  const sources = assignedSources(value);
  if (sources === undefined) return undefined;
  // What may be a source in no known order is copied on its own: it hides no other source's field.
  const possible = sources.possible.flatMap((each) => framedAssignedMembers([each], key, methods));
  return [...framedAssignedMembers(sources.ordered, key, methods), ...possible];
}

/** The keys the setters of the prototypes installed so far answer, or that one cannot be read. */
interface InstalledSetters {
  readonly keys: string[];
  unreadable: boolean;
}

/**
 * Ordered copy sources preserve their last definite selected field. Each source's fields are
 * copied in order; the prototypes and setters they install are retained.
 */
export function framedAssignedMembers(
  sources: readonly Expression[],
  key: string,
  methods?: Set<MethodDeclaration>,
): readonly AssignedFrameSource[] {
  const copiedMethods = methods === undefined ? undefined : new Set<MethodDeclaration>();
  let values: AssignedFrameSource[] = [];
  const inherited: AssignedFrameSource[] = [];
  const setters: InstalledSetters = { keys: [], unreadable: false };
  for (const source of sources) {
    const object = unwrapped(source);
    if (!isObjectLiteralExpression(object)) {
      values.push({ value: source, keys: [key] });
      inherited.push(...keyedValues(source, setters.keys));
      continue;
    }
    inherited.push(...copiedPrototypes(object, key));
    const prototypeSetter = setters.unreadable || setters.keys.includes('__proto__');
    installSetters(object, setters);
    if (setters.unreadable || setters.keys.length > 0)
      inherited.push(...copiedValues(object, setters.keys, prototypeSetter));
    const selected = ownEntries(object, key, methods !== undefined);
    if (selected.own) {
      values = selected.values;
      copiedMethods?.clear();
    } else values.push(...selected.values);
    retainMethods(copiedMethods, selected.methods);
  }
  retainMethods(methods, copiedMethods);
  return [...values, ...inherited];
}

/** Record only methods still selected after the literal or ordered copies finish. */
function retainMethods(
  target: Set<MethodDeclaration> | undefined,
  values: Iterable<MethodDeclaration> | undefined,
): void {
  if (target === undefined || values === undefined) return;
  for (const value of values) target.add(value);
}

/** The possible prototypes installed by enumerable own entries from the sources of Object.assign. */
export function framedCopiedPrototypes(
  target: ObjectLiteralExpression,
  sources: readonly Expression[],
): readonly AssignedFrameSource[] {
  if (sources.length === 0 || nullPrototype(target) || ownEntries(target, '__proto__').own)
    return [];
  return sources.flatMap((source) => {
    const object = unwrapped(source);
    if (isPrimitiveNonObjectLeaf(object)) return [];
    if (!isObjectLiteralExpression(object)) return [{ value: source, keys: ['__proto__'] }];
    return ownEntries(object, '__proto__').values.filter(
      ({ value, keys }) => keys.length > 0 || !isPrimitiveNonObjectLeaf(unwrapped(value)),
    );
  });
}

/**
 * The empty target inherits `Object.prototype`'s `__proto__` setter, so a source's own `__proto__`
 * entry, copied with `Set`, becomes the target's prototype, which a field is then read from. A later
 * write may meet a setter of that prototype, so no later field hides it.
 */
function copiedPrototypes(
  object: ObjectLiteralExpression,
  key: string,
): readonly AssignedFrameSource[] {
  const prototypes = ownEntries(object, '__proto__').values;
  return prototypes.map((each) => ({ value: each.value, keys: [...each.keys, key] }));
}

/** Each key a setter may be given a source's value under, as that source's member of it. */
function keyedValues(source: Expression, keys: readonly string[]): readonly AssignedFrameSource[] {
  return keys.map((name) => ({ value: source, keys: [name] }));
}

/**
 * The prototypes a literal's own `__proto__` entries install add the keys of their setters: those of
 * the set accessors of a literal and of its written prototypes. A prototype the compile cannot
 * read, or a setter's key it cannot, leaves the keys unknown.
 */
function installSetters(object: ObjectLiteralExpression, setters: InstalledSetters): void {
  for (const prototype of ownEntries(object, '__proto__').values) {
    const keys = setterKeys(prototype);
    if (keys === undefined) setters.unreadable = true;
    else setters.keys.push(...keys);
  }
}

/** The keys of the set accessors of a literal prototype and of its written prototypes. */
function setterKeys(prototype: AssignedFrameSource): readonly string[] | undefined {
  if (prototype.keys.length > 0) return undefined;
  const found: string[] = [];
  const pending = [prototype.value];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const object = unwrapped(at);
    if (!isObjectLiteralExpression(object)) return undefined;
    for (const property of object.properties) {
      if (!isSetAccessorDeclaration(property)) continue;
      const names = memberNames(property.name);
      if (names === undefined) return undefined;
      found.push(...names);
    }
    pending.push(...framedLiteralPrototypes(object));
  }
  return found;
}

/**
 * A setter the target's prototype holds is called with each value copied after it and may store
 * it under any key: the values of a literal's own entries are possible values of any field, and an
 * opaque spread's member of each key a setter answers. A written `__proto__: value` is no entry,
 * and an own `__proto__` entry sets a prototype, unless an earlier prototype's setter answers
 * `__proto__`, or may, where the compile cannot read it: the entry is then given to the setter.
 */
function copiedValues(
  object: ObjectLiteralExpression,
  setters: readonly string[],
  prototypeSetter: boolean,
): readonly AssignedFrameSource[] {
  const found: AssignedFrameSource[] = [];
  const pending = [object];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    for (const property of at.properties) {
      if (isSpreadAssignment(property)) {
        const spread = unwrapped(property.expression);
        if (isObjectLiteralExpression(spread)) pending.push(spread);
        else found.push(...keyedValues(property.expression, setters));
      } else if (copiedEntry(property, prototypeSetter)) {
        found.push(...entryValues(property).map((value) => ({ value, keys: [] })));
      }
    }
  }
  return found;
}

/** Whether a property is an own entry a setter may be given: not a written prototype, nor one set. */
function copiedEntry(
  property: Exclude<ObjectLiteralExpression['properties'][number], SpreadAssignment>,
  prototypeSetter: boolean,
): boolean {
  if (isPropertyAssignment(property) && prototypeName(property.name)) return false;
  const names = memberNames(property.name);
  return prototypeSetter || names?.length !== 1 || names[0] !== '__proto__';
}

/**
 * A member a literal's own fields do not define is read from the prototype its written `__proto__`
 * entry sets, getters included; a computed or shorthand `__proto__` defines a field instead. The
 * member `__proto__` is the prototype's own field of that name where it has one, and otherwise the
 * `Object.prototype` getter, which answers the literal's prototype itself: both stay possible.
 */
function inheritedEntries(
  object: ObjectLiteralExpression,
  key: string,
): readonly AssignedFrameSource[] {
  const prototypes = framedLiteralPrototypes(object);
  return [
    ...prototypes.map((value) => ({ value, keys: [key] })),
    ...(key === '__proto__' ? prototypes.map((value) => ({ value, keys: [] })) : []),
  ];
}

/** The prototypes a literal's written `__proto__` entries set, other than `null`. */
export function framedLiteralPrototypes(object: ObjectLiteralExpression): readonly Expression[] {
  const prototypes: Expression[] = [];
  for (const property of object.properties) {
    if (!isPropertyAssignment(property) || !prototypeName(property.name)) continue;
    if (unwrapped(property.initializer).kind !== SyntaxKind.NullKeyword)
      prototypes.push(property.initializer);
  }
  return prototypes;
}

/** The spelling that sets a literal's prototype rather than naming its own field. */
function prototypeName(name: PropertyName): boolean {
  return (isIdentifier(name) || isStringLiteral(name)) && name.text === '__proto__';
}

/**
 * The sources of a native assign into a fresh empty target, which has no source-written setter that
 * could intercept a copy: those in the order written, and, where a spread ends that order, those
 * that stay possible past it (`framedPossibleArguments`) — a source written after a spread the
 * compile cannot read is still copied, whatever the spread holds. What the call spreads is then a
 * possible source as well, one no reader follows: the field stays unread there, not absent, as for
 * a single source that is no literal.
 */
function assignedSources(value: Expression): AssignedSources | undefined {
  if (!isCallExpression(value) || globalPathOf(value.expression)?.join('.') !== 'Object.assign')
    return undefined;
  const prefix = framedArgumentPrefix(value, value.arguments, Infinity);
  const target = prefix.values[0];
  const object = target === undefined ? undefined : unwrapped(target);
  if (object === undefined || !isObjectLiteralExpression(object) || object.properties.length > 0)
    return undefined;
  const ordered = prefix.values.slice(1);
  if (!prefix.unknown && prefix.alternatives === undefined) return { ordered, possible: [] };
  const spread = value.arguments.flatMap((each) =>
    isSpreadElement(each) ? [each.expression] : [],
  );
  return { ordered, possible: [...framedPossibleArguments(prefix), ...spread] };
}

/** The sources of a native assign: those in the order written, and those possible in no known order. */
interface AssignedSources {
  readonly ordered: readonly Expression[];
  readonly possible: readonly Expression[];
}

/** One literal's own descriptor state, before a spread copies its values as ordinary data. */
interface EntryReading {
  readonly pending: ObjectLiteralExpression['properties'][number][];
  methods: MethodDeclaration[] | undefined;
  values: AssignedFrameSource[];
  getter: readonly AssignedFrameSource[] | undefined;
  own: boolean;
}

/** The sources of one own field after the written literal's entries and spreads are applied. */
export function framedOwnObjectSources(
  object: ObjectLiteralExpression,
  key: string,
): readonly AssignedFrameSource[] {
  return ownEntries(object, key).values;
}

/**
 * Literal spreads copy data values; a setter pairs only with a getter on the same receiver. A written
 * `__proto__` sets the literal's prototype rather than an entry: it is no own field to read or copy.
 */
function ownEntries(object: ObjectLiteralExpression, key: string, methods = false): EntryReading {
  const pending: EntryReading[] = [entryReading(object, methods)];
  while (pending.length > 0) {
    const at = pending.at(-1);
    if (at === undefined) break;
    const property = at.pending.pop();
    if (property === undefined) {
      const completed = completeEntries(pending);
      if (completed !== undefined) return completed;
      continue;
    }
    if (spreadEntry(property, at, key, pending)) continue;
    if (isPropertyAssignment(property) && prototypeName(property.name)) continue;
    selectEntry(at, property, key);
  }
  return entryReading(object, methods);
}

/** A completed spread copies its value but cannot transfer its original getter/setter pair. */
function completeEntries(pending: EntryReading[]): EntryReading | undefined {
  const completed = pending.pop();
  if (completed === undefined) return undefined;
  const parent = pending.at(-1);
  if (parent === undefined) return completed;
  if (completed.own) {
    parent.values = completed.values;
    parent.methods = completed.methods;
    parent.getter = undefined;
    parent.own = true;
  } else {
    parent.values.push(...completed.values);
    if (completed.methods !== undefined) parent.methods?.push(...completed.methods);
  }
  return undefined;
}

/** An empty literal spread changes no descriptor; opaque spread values remain possible data. */
function spreadEntry(
  property: ObjectLiteralExpression['properties'][number],
  at: EntryReading,
  key: string,
  pending: EntryReading[],
): boolean {
  if (!isSpreadAssignment(property)) return false;
  const spread = unwrapped(property.expression);
  if (isObjectLiteralExpression(spread))
    pending.push(entryReading(spread, at.methods !== undefined));
  else at.values.push({ value: property.expression, keys: [key] });
  return true;
}

/** Each nested literal starts with no selected property or accessor pair. */
function entryReading(object: ObjectLiteralExpression, methods: boolean): EntryReading {
  return {
    pending: object.properties.toReversed(),
    values: [],
    methods: methods ? [] : undefined,
    getter: undefined,
    own: false,
  };
}

/** A definite field replaces earlier candidates; opaque names retain all possible selected values. */
function selectEntry(
  at: EntryReading,
  property: ObjectLiteralExpression['properties'][number],
  key: string,
): void {
  if (isSpreadAssignment(property)) return;
  const names = memberNames(property.name);
  if (names !== undefined && !names.includes(key)) return;
  if (names?.length === 1) at.methods?.splice(0);
  if (isMethodDeclaration(property)) at.methods?.push(property);
  const values = entryValues(property).map((value) => ({ value, keys: [] }));
  if (names?.length === 1) {
    at.own = true;
    if (isSetAccessorDeclaration(property)) {
      at.values = [...(at.getter ?? [])];
      return;
    }
    at.values = values;
    at.getter = isGetAccessorDeclaration(property) ? values : undefined;
  } else {
    at.values.push(...values);
    if (isGetAccessorDeclaration(property)) at.getter = [...(at.getter ?? []), ...values];
  }
}

/**
 * Data entries and synchronous getter returns retain their original lexical source expressions. A
 * getter whose flow the compile does not follow, a statement it has no rule for between its returns,
 * may return any `return` it writes: none of them is taken for a value it does not return.
 */
function entryValues(node: ObjectLiteralExpression['properties'][number]): readonly Expression[] {
  if (isPropertyAssignment(node)) return [node.initializer];
  if (isShorthandPropertyAssignment(node) && isIdentifier(node.name)) return [node.name];
  if (!isGetAccessorDeclaration(node) || node.body === undefined || answersLater(node)) return [];
  return (
    framedFactoryReturns(node.body, (statement) =>
      /^const\s/u.test(statement.declarationList.getText(statement.getSourceFile())),
    ) ?? returnedBy(node)
  );
}

/** Known computed alternatives retain lexical key bindings; unresolved names may replace any field. */
function memberNames(name: PropertyName | undefined): readonly string[] | undefined {
  if (name === undefined) return undefined;
  if (isComputedPropertyName(name)) return framedKeyNames(name.expression);
  if (isNumericLiteral(name)) return [String(Number(name.text))];
  return isIdentifier(name) || isStringLiteral(name) || isNoSubstitutionTemplateLiteral(name)
    ? [name.text]
    : undefined;
}
