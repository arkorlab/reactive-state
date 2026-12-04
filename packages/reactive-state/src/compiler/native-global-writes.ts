import {
  type CallExpression,
  type ConditionalExpression,
  type Expression,
  type NewExpression,
  type Node,
  type SourceFile,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import type { WriteReading } from './cross-write-types.ts';
import { environmentFormalWrite } from './environment-formal-writes.ts';
import { importedEnvironmentHandoff } from './environment-imported-handoffs.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedSelectedMembers } from './framed-forwarded-selections.ts';
import { framedKeyNames } from './framed-keys.ts';
import { framedLogicalValues } from './framed-native-logical-values.ts';
import { framedCondition } from './framed-sources.ts';
import { framedCallReplaced, framedCallReturns } from './framed-values.ts';
import { runsPerCall } from './kept-code.ts';
import { nativeAwaitedGlobalReturns } from './native-awaited-imported-returns.ts';
import {
  inheritedErrorConstructor,
  inheritedErrorInstance,
  inheritedTypedArrayConstructor,
  TYPED_ARRAY_CONSTRUCTOR,
  TYPED_ARRAY_PROTOTYPE,
} from './native-constructor-ancestors.ts';
import { nativeMemberSources } from './native-element-sources.ts';
import * as nativeCache from './native-global-cache.ts';
import { immutableAlias, nativeGlobal } from './native-global-identifiers.ts';
import { nativeGlobalSelections } from './native-global-selections.ts';
import { nativeImportedConstructions } from './native-imported-constructions.ts';
import { nativeImportedReturns } from './native-imported-returns.ts';
import { nativeJsonSelectedHolders } from './native-json-selected-holders.ts';
import { literalInheritsObject, literalNativeHolders } from './native-literal-prototype.ts';
import { nativeMethodInheritsFunction } from './native-method-function.ts';
import { sourceNullConstruction } from './native-null-construction.ts';
import { nativeNumericConstantHolders } from './native-numeric-constant.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import {
  nativeCallableInheritsFunction,
  nativeInstanceConstructor,
  nativeObjectPrototypeNamespace,
  nullPrototypeInstance,
} from './native-platform-inheritance.ts';
import { isNativeObjectPrototype, nativeProtoKeyWrites } from './native-proto-keys.ts';
import {
  nativeConstructorPrototypeHolder,
  nativeErrorPrototypeSelected,
  recordLiteralPrototypeAccessor,
  nativeSelectedPrototypeGet,
  nativeObjectPrototypeGet,
} from './native-prototype-get.ts';
import { rememberPrototypeWrites } from './native-prototype-writes.ts';
import { sourceCallableHolder } from './native-source-callable.ts';
import { reflectedRead } from './render-intl-reflections.ts';
import {
  regexpConstructionAnswers,
  regexpConstructionSelections,
} from './render-regexp-construction-returns.ts';
import { readsBinding } from './scope.ts';
import { isScript } from './typescript.ts';
import { firstIn } from './untracked-reads.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { writtenArgumentBy, writtenBy } from './written.ts';

/** Request-time writes and reads of a native global share that original holder. */
const OBJECT_PROTOTYPE = 'Object.prototype';
const ERROR_PROTOTYPE = 'Error.prototype';
const PROTOTYPES = new Set([ERROR_PROTOTYPE, OBJECT_PROTOTYPE, TYPED_ARRAY_PROTOTYPE]);
const LITERAL_HOLDER = 'literal:';
const READS = new WeakMap<SourceFile, ReadonlySet<string>>();
const READS_BY_READER = new WeakMap<WriteReading, WeakMap<SourceFile, ReadonlySet<string>>>();

/** The first source-known request writer of each native holder in the application roots. */
export function nativeGlobalWriters(
  files: Iterable<string>,
  parse: (file: string) => SourceFile,
  reading?: WriteReading,
  lateFiles: ReadonlySet<string> = new Set(),
): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  const all = [...files];
  // Whether what arrays inherit may hold a number's key: read of every module the application runs.
  rememberPrototypeWrites(all, parse);
  for (const file of all) {
    if (!isScript(file)) continue;
    const source = parse(file);
    const writes = nativeGlobalWrites(source, reading, lateFiles.has(file));
    for (const name of writes) if (!found.has(name)) found.set(name, file);
  }
  return found;
}

/** The first written native holder whose original value this server-rendered file may read. */
export function nativeGlobalRead(
  source: SourceFile,
  writers: ReadonlyMap<string, string>,
  reading?: WriteReading,
): { readonly name: string; readonly writer: string } | undefined {
  if (writers.size === 0) return undefined;
  for (const name of nativeGlobalReads(source, reading)) {
    const writer = writers.get(name);
    if (writer !== undefined) return { name, writer };
  }
  return undefined;
}

/** All original mutation targets retain their native global holder at request time. */
function nativeGlobalWrites(
  source: SourceFile,
  reading?: WriteReading,
  lateInitialization = false,
): ReadonlySet<string> {
  const cache = lateInitialization
    ? nativeCache.nativeGlobalLateWriterCache(reading)
    : nativeCache.nativeGlobalWriterCache(reading);
  const cached = cache.get(source);
  if (cached !== undefined) return cached;
  const found = new Set<string>();
  firstIn(
    [source],
    (node) => {
      const first = writtenBy(node);
      const targets =
        first === undefined ? writtenArgumentBy(node) : [first, ...writtenArgumentBy(node)];
      if (targets.length === 0 && !isCallExpression(node)) return;
      if (!lateInitialization && !runsPerCall(node)) return;
      importedEnvironmentHandoff(node, (value) => {
        const holders = nativeGlobals(value, reading, { prototypeWrites: found });
        for (const holder of holders) found.add(holder);
        return false;
      });
      for (const target of targets) addNativeWrite({ node, first }, target, found, reading);
    },
    browserOnlyIn(source),
  );
  cache.set(source, found);
  return found;
}

function addNativeWrite(
  frame: { readonly node: Node; readonly first: Node | undefined },
  target: Node,
  found: Set<string>,
  reading?: WriteReading,
): void {
  const receiver = writtenMemberReceiver(frame.node, target, frame.first);
  const written = nativeGlobals(target, reading, {
    prototypeWrites: receiver === undefined ? found : undefined,
    inheritedWrites: receiver === undefined,
  });
  const exclusive = prototypeOwner(receiver);
  for (const name of written) {
    if (exclusive === name) continue;
    if (receiver === undefined || !PROTOTYPES.has(name)) found.add(name);
  }
  if (receiver !== undefined) {
    const receivers = nativeGlobals(receiver, reading, {
      prototypeWrites: found,
      inheritedWrites: true,
    });
    for (const name of receivers) {
      if (PROTOTYPES.has(name)) found.add(name);
    }
  }
  for (const name of nativeProtoKeyWrites(frame.node, target, receiver)) found.add(name);
  const overflow = environmentFormalWrite(frame.node, target, (value) => {
    const holders = nativeGlobals(value, reading, {
      prototypeWrites: found,
      inheritedWrites: true,
    });
    for (const holder of holders) if (holder !== exclusive) found.add(holder);
    return false;
  });
  if (overflow) allNativeHolders(found);
}

/** The exact shared prototype's members occupy a different holder from its constructor. */
function prototypeOwner(receiver: Expression | undefined): string | undefined {
  if (receiver === undefined) return undefined;
  const path = nativeCallableSource(receiver).path;
  if (
    path?.length === 2 &&
    path[1] === 'prototype' &&
    (path[0] === 'Object' || path[0] === 'Error')
  )
    return path[0];
  if (
    isCallExpression(receiver) &&
    nativeSelectedPrototypeGet(receiver, []).includes(TYPED_ARRAY_PROTOTYPE)
  )
    return TYPED_ARRAY_CONSTRUCTOR;
  return undefined;
}

/** A direct assignment writes the last member's receiver, not the member value itself. */
function writtenMemberReceiver(
  node: Node,
  target: Node,
  first: Node | undefined,
): Expression | undefined {
  if (target !== first || !isExpression(target)) return undefined;
  if (
    !isBinaryExpression(node) &&
    !isPrefixUnaryExpression(node) &&
    !isPostfixUnaryExpression(node) &&
    !isDeleteExpression(node)
  )
    return undefined;
  const value = unwrapped(target);
  return isPropertyAccessExpression(value) || isElementAccessExpression(value)
    ? value.expression
    : undefined;
}

/** Reads confined to browser-only code do not observe authority render inputs. */
function nativeGlobalReads(source: SourceFile, reading?: WriteReading): ReadonlySet<string> {
  const cache = nativeCache.nativeGlobalCache(READS, READS_BY_READER, reading);
  const cached = cache.get(source);
  if (cached !== undefined) return cached;
  const found = new Set<string>();
  firstIn(
    [source],
    (node) => {
      for (const name of nativeGlobals(node, reading)) found.add(name);
      addInheritedReads(node, found, reading);
    },
    browserOnlyIn(source),
  );
  cache.set(source, found);
  return found;
}

const RETURN_LIMIT = 2048;
const CONSTRUCT: ReadonlySet<string> = new Set(['Reflect.construct']);
/** Native members can observe their prototype holders without changing their own write holder. */
function addInheritedReads(node: Node, found: Set<string>, reading?: WriteReading): void {
  const target =
    isPropertyAccessExpression(node) || isElementAccessExpression(node)
      ? node.expression
      : reflectedRead(node)?.target;
  if (target === undefined) return;
  const inherited = nativeGlobals(target, reading, { literalReads: true });
  for (const name of inherited) {
    if (name.startsWith(LITERAL_HOLDER)) {
      addLiteralRead(name, found);
      continue;
    }
    if (name === 'NaN' || name === 'Infinity') {
      found.add('Number').add(OBJECT_PROTOTYPE);
    }
    if (inheritedTypedArrayConstructor(name)) found.add(TYPED_ARRAY_CONSTRUCTOR);
    const inheritsFunction =
      name === TYPED_ARRAY_CONSTRUCTOR || nativeCallableInheritsFunction(name);
    if (inheritsFunction) found.add('Function');
    if (inheritedErrorConstructor(name)) found.add('Error');
    if (inheritsFunction || name === OBJECT_PROTOTYPE || nativeObjectPrototypeNamespace(name))
      found.add(OBJECT_PROTOTYPE);
  }
}

/** An Error subclass instance also reads its shared Error prototype. */
function addLiteralRead(name: string, found: Set<string>): void {
  const holder = name.slice(LITERAL_HOLDER.length);
  found.add(holder);
  if (inheritedErrorInstance(holder)) found.add(ERROR_PROTOTYPE);
  if (inheritedTypedArrayConstructor(holder)) found.add(TYPED_ARRAY_PROTOTYPE);
}

interface GlobalReading {
  readonly value: Expression;
  readonly point: Node;
  readonly keys: readonly string[];
}

interface GlobalOptions {
  readonly literalReads?: boolean;
  readonly prototypeWrites?: Set<string> | undefined;
  readonly inheritedWrites?: boolean;
}

/** Source-known synchronous returns retain each possible native holder and original selection. */
function nativeGlobals(
  node: Node,
  reading?: WriteReading,
  options: GlobalOptions = {},
): ReadonlySet<string> {
  const { literalReads = false, prototypeWrites, inheritedWrites = false } = options;
  const found = new Set<string>();
  const pending: GlobalReading[] = isExpression(node)
    ? [{ value: node, point: node, keys: [] }]
    : [];
  const seen = new Map<Node, Set<string>>();
  let visits = 0;
  while (pending.length > 0) {
    if (visits >= RETURN_LIMIT) return allNativeHolders(found, prototypeWrites);
    visits += 1;
    const next = pending.pop();
    if (next === undefined) break;
    const value = unwrapped(next.value);
    recordLiteralPrototypeAccessor(value, next.keys, prototypeWrites);
    if (!rememberGlobalReading(seen, value, next.keys)) continue;
    if (recordNativeIdentity(value, next.keys, found, literalReads)) continue;
    const sources = globalSources(value, next, reading, inheritedWrites);
    if (sources === undefined || pending.length + sources.length > RETURN_LIMIT)
      return allNativeHolders(found, prototypeWrites);
    pending.push(...sources);
  }
  return found;
}

function recordNativeIdentity(
  value: Expression,
  keys: readonly string[],
  found: Set<string>,
  literalReads: boolean,
): boolean {
  if (literalReads) recordValuePrototypeReads(value, keys, found);
  if (isNativeObjectPrototype(value, keys)) found.add(OBJECT_PROTOTYPE);
  if (nativeErrorPrototypeSelected(value, keys)) found.add(ERROR_PROTOTYPE);
  const constructorPrototype = isCallExpression(value)
    ? nativeConstructorPrototypeHolder(value)
    : undefined;
  if (constructorPrototype !== undefined) found.add(constructorPrototype);
  if (isCallExpression(value) && nativeObjectPrototypeGet(value)) found.add(OBJECT_PROTOTYPE);
  if (isCallExpression(value))
    for (const holder of nativeSelectedPrototypeGet(value, keys)) {
      found.add(holder);
      if (holder === 'Error') found.add(ERROR_PROTOTYPE);
    }
  const direct = nativeGlobal(value);
  if (direct === undefined) return false;
  found.add(direct);
  return true;
}

/** Selected value identities retain their possible inherited holders only for reader queries. */
function recordValuePrototypeReads(
  value: Expression,
  keys: readonly string[],
  found: Set<string>,
): void {
  if (keys.length === 0) {
    const holders = literalNativeHolders(value);
    const instance = nativeInstanceHolder(value);
    for (const holder of holders) found.add(`${LITERAL_HOLDER}${holder}`);
    if (instance !== undefined) found.add(`${LITERAL_HOLDER}${instance}`);
    if (instance !== undefined || holders.length > 0 || literalInheritsObject(value))
      found.add(OBJECT_PROTOTYPE);
    if (isNewExpression(value) && !nullConstruction(value)) found.add(OBJECT_PROTOTYPE);
  }
  for (const holder of nativeNumericConstantHolders(value, keys)) found.add(holder);
  for (const holder of nativeJsonSelectedHolders(value, keys)) found.add(holder);
  if (sourceCallableHolder(value, keys) || nativeMethodInheritsFunction(value, keys)) {
    found.add(`${LITERAL_HOLDER}Function`).add(OBJECT_PROTOTYPE);
  }
}

/** A native construction preserves an instance holder without treating it as its constructor. */
function nativeInstanceHolder(value: Expression): string | undefined {
  if (!isNewExpression(value)) return undefined;
  const name = nativeConstructionName(value);
  return name !== undefined &&
    nativeInstanceConstructor(name) &&
    !nullPrototypeInstance(value, name)
    ? name
    : undefined;
}

function nativeConstructionName(value: NewExpression): string | undefined {
  const target = unwrapped(value.expression);
  const path = nativeCallableSource(target).path;
  const fallback = path === undefined && isIdentifier(target) ? nativeGlobal(target) : undefined;
  return path?.length === 1 ? path[0] : fallback;
}

function nullConstruction(value: NewExpression): boolean {
  const name = nativeConstructionName(value);
  return (
    (name !== undefined && nullPrototypeInstance(value, name)) || sourceNullConstruction(value)
  );
}

/** Each original value and selected path is visited at most once. */
function rememberGlobalReading(
  seen: Map<Node, Set<string>>,
  value: Expression,
  keys: readonly string[],
): boolean {
  const path = JSON.stringify(keys);
  const paths = seen.get(value) ?? new Set<string>();
  if (paths.has(path)) return false;
  paths.add(path);
  seen.set(value, paths);
  return true;
}

/** A bounded walk that cannot resolve its sources preserves every native holder possibility. */
function allNativeHolders(found: Set<string>, prototypeWrites?: Set<string>): ReadonlySet<string> {
  found.add(OBJECT_PROTOTYPE);
  found.add(ERROR_PROTOTYPE);
  found.add(TYPED_ARRAY_CONSTRUCTOR);
  found.add(TYPED_ARRAY_PROTOTYPE);
  for (const name of BUILT_INS) found.add(name);
  for (const name of PLATFORM_ALIKE) found.add(name);
  if (prototypeWrites !== undefined) for (const name of found) prototypeWrites.add(name);
  return found;
}

/** A call return or a member selection retains its source node and lexical read point. */
function globalSources(
  value: Expression,
  reading: GlobalReading,
  resolver?: WriteReading,
  inheritedWrites = false,
): readonly GlobalReading[] | undefined {
  if (isAwaitExpression(value)) {
    const sources = nativeAwaitedGlobalReturns(value, resolver);
    return sources?.map((source) => ({ value: source, point: source, keys: reading.keys }));
  }
  if (isConditionalExpression(value)) return conditionalSources(value, reading);
  const logical = framedLogicalValues(value);
  if (logical !== undefined) return logical.map((branch) => ({ ...reading, value: branch }));
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value))
    return nativeMemberSources(value, reading, inheritedWrites);
  if (isNewExpression(value)) return constructionSources(value, reading, resolver);
  if (isCallExpression(value)) return callSources(value, reading, resolver);
  if (reading.keys.length === 0 && isIdentifier(value) && readsBinding(value)) {
    const initial = immutableAlias(value);
    if (initial !== undefined) return [{ ...reading, value: initial, point: initial }];
  }
  if (reading.keys.length === 0) return [];
  return nativeGlobalSelections(value, reading.keys, reading.point);
}

/** Constructed source returns retain their original holder and selected member paths. */
function constructionSources(
  value: NewExpression | CallExpression,
  reading: GlobalReading,
  resolver?: WriteReading,
): readonly GlobalReading[] | undefined {
  const target = isNewExpression(value)
    ? value.expression
    : nativePrefixArguments(value, CONSTRUCT, 2)?.[0];
  if (target === undefined) return [];
  const imported = nativeImportedConstructions(value, reading.keys, resolver, target);
  if (imported === undefined) return undefined;
  if (reading.keys.length === 0) {
    const answers = regexpConstructionAnswers(value);
    if (answers === undefined) return undefined;
    return [
      ...answers.map((answer) => ({ value: answer, point: answer, keys: [] })),
      ...imported.map((source) => ({ ...source, point: source.value })),
    ];
  }
  const selected = regexpConstructionSelections(value, reading.keys);
  if (selected === undefined || selected.some((source) => source.keys.includes(undefined)))
    return undefined;
  return [
    ...selected.map((source) => {
      return {
        value: source.value,
        point: source.value,
        keys: source.keys as readonly string[],
      };
    }),
    ...imported.map((source) => ({ ...source, point: source.value })),
  ];
}

/**
 * Original local and imported return answers retain their selected keys. A source function the
 * reader cannot pin to one body, as a write or another implementation of its name may replace it,
 * may answer any native holder.
 */
function callSources(
  value: CallExpression,
  reading: GlobalReading,
  resolver?: WriteReading,
): readonly GlobalReading[] | undefined {
  if (framedCallReplaced(value, frameDeclarationOf)) return undefined;
  const returned = framedCallReturns(value, frameDeclarationOf) ?? [];
  const constructed = constructionSources(value, reading, resolver);
  if (constructed === undefined) return undefined;
  const imports = nativeImportedReturns(value, reading.keys, resolver);
  if (imports === undefined) return undefined;
  return [
    ...reflectedSources(value, reading),
    ...constructed,
    ...returned.map((each) => ({ value: each, point: each, keys: reading.keys })),
    ...imports.map((each) => ({ value: each.value, point: each.value, keys: each.keys })),
  ];
}

/** A native Reflect.get keeps its original target and selected own member path. */
function reflectedSources(value: CallExpression, reading: GlobalReading): readonly GlobalReading[] {
  const reflected = reflectedRead(value);
  if (reflected === undefined) return [];
  const names = reflected.key === undefined ? undefined : framedKeyNames(reflected.key);
  if (names !== undefined)
    return names.map((name) => {
      return {
        value: reflected.target,
        point: value,
        keys: [name, ...reading.keys],
      };
    });
  return framedSelectedMembers(reflected.target, [], value).map((member) => {
    return {
      value: member.value,
      point: value,
      keys: [...member.keys, ...reading.keys],
    };
  });
}

/** A conditional preserves only branches possible at the original read point. */
function conditionalSources(value: ConditionalExpression, reading: GlobalReading): GlobalReading[] {
  const condition = framedCondition(value.condition);
  const branches =
    condition === undefined
      ? [value.whenTrue, value.whenFalse]
      : [condition ? value.whenTrue : value.whenFalse];
  return branches.map((branch) => ({ ...reading, value: branch }));
}
