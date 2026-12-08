import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isExpression,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { declaredName } from './cross-declarations.ts';
import { exportsOf } from './cross-exports.ts';
import { changedReferences } from './cross-targets.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { assignedNativeCallerArguments } from './native-assigned-callers.ts';
import { nativeCloneCall as localNativeCloneCall, nativeClonePath } from './native-body-writes.ts';
import { importedNativeReceiverChanges } from './native-borrowed-receivers.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeDescriptorValueSource } from './native-descriptor-value-sources.ts';
import { nativeCallableSource, type NativeOutputCall } from './native-out-writes.ts';
import { importedNativePipeWrites } from './native-pipe-writes.ts';
import { nativeRegExpSymbolPath } from './native-regexp-callables.ts';
import { nativeStreamLockWrites } from './native-stream-lock-writes.ts';
import { cloneTransferSelections, transferWrites } from './transfer-writes.ts';
import { isScript } from './typescript.ts';
import {
  assignedTo,
  declaringOf,
  type Given,
  type Imported,
  importsIn,
} from './write-declarations.ts';
import { afterMember, membersGiven } from './write-members.ts';
import { CHANGING_FUNCTIONS } from './written.ts';

export interface Reading {
  readonly parse: (file: string) => SourceFile;
  readonly targetOf: (specifier: string, from: string) => string | undefined;
}

interface ValueSelection {
  readonly value: Expression;
  readonly keys: readonly string[];
}

interface ImportSelection {
  readonly imported: Imported;
  readonly from: string;
  readonly keys: readonly string[];
}

export type Selection = ValueSelection | ImportSelection;
type ValueSelector = (value: Expression, keys: readonly string[]) => ValueSelection | undefined;

interface NativeInvocation extends NativeOutputCall {
  readonly receiver: Expression | undefined;
}

const LIMIT = {
  follows: 32,
  arguments: 5,
  cloneCaptured: 3,
  arrayEnd: 4_294_967_295,
  reflectSetReceiver: 3,
} as const;
const REGEXP_PROTOTYPE = 'RegExp.prototype.';
const REGEXP_METHODS = new Set([
  'exec',
  'Symbol.match',
  'Symbol.matchAll',
  'Symbol.replace',
  'Symbol.search',
  'Symbol.split',
  'test',
]);
const PATHS = new WeakMap<Reading, WeakMap<Expression, string | undefined>>();

/** Imported native candidates belong only to this program reading, never a global identity proof. */
export function prepareImportedNativeCalls(reading: Reading): void {
  PATHS.set(reading, new WeakMap());
}

/** Ordinary and imported native clones retain the same policy for their actual borrowed receiver. */
export function nativeCloneCall(source: Expression, reading: Reading): boolean {
  return (
    localNativeCloneCall(source) || nativeClonePath(importedNativePath(source, reading)?.split('.'))
  );
}

/** Exact native RegExp callables keep the imported actual receiver's existing flag classification. */
export function nativeRegExpMethod(source: Expression, reading: Reading): string | undefined {
  const path =
    importedNativePath(source, reading) ??
    (nativeCallableSource(source).path ?? nativeRegExpSymbolPath(source))?.join('.');
  if (path?.startsWith(REGEXP_PROTOTYPE) !== true) return undefined;
  const method = path.slice(REGEXP_PROTOTYPE.length);
  return REGEXP_METHODS.has(method) ? method : undefined;
}

/** Ordinary changed references keep their meaning beside positive imported native arguments. */
export function nativeChanges(
  node: Node,
  known: readonly Expression[],
  reading: Reading,
): readonly Expression[] {
  return [
    ...known,
    ...importedNativeWrites(node, reading).flatMap((target) => changedReferences(node, target)),
    ...importedNativePipeWrites(node, (source) => nativeArgumentPath(source, reading)).flatMap(
      (target) => changedReferences(node, target),
    ),
    ...nativeStreamLockWrites(node, (source) => importedNativePath(source, reading)).flatMap(
      (target) => changedReferences(node, target),
    ),
    ...assignedNativeCallerArguments(node).flatMap((target) => changedReferences(node, target)),
  ];
}

/** Ordinary and imported clone options retain selected transfer-member import following. */
export function nativeTransferSelections(call: CallExpression, reading: Reading): readonly Given[] {
  return [
    ...cloneTransferSelections(call),
    ...cloneInvocations(call, reading).flatMap((invoked): readonly Given[] => {
      const path = nativeArgumentPath(invoked.source, reading);
      if (path !== 'structuredClone') return [];
      if (invoked.unknownList !== undefined)
        return [
          ...cloneAppliedReplacements(call, invoked, reading),
          ...(cloneAppliedArguments(invoked, reading) === undefined
            ? [{ value: invoked.unknownList, keys: ['1', 'transfer'] }]
            : []),
        ];
      return cloneTransferSelections(call, { ...invoked, nativePath: path });
    }),
  ];
}

/** Positive native argument writes beside ordinary source, receiver and fallback candidates. */
export function importedNativeWrites(node: Node, reading: Reading): readonly Node[] {
  if (!isCallExpression(node)) return [];
  return cloneInvocations(node, reading).flatMap((invoked) => {
    const path = nativeArgumentPath(invoked.source, reading);
    const targets = writableArguments(node, invoked, path);
    const receiver = invoked.receiver;
    return receiver !== undefined && importedNativeReceiverChanges(path, receiver)
      ? [...targets, receiver]
      : targets;
  });
}

/** Existing argument slots keep their positive output holders beside a separate actual receiver. */
function writableArguments(
  call: CallExpression,
  invoked: NativeInvocation,
  path: string | undefined,
): readonly Node[] {
  if (path === 'structuredClone')
    return invoked.unknownList === undefined
      ? (transferWrites(call, { ...invoked, nativePath: path }) ?? [])
      : [];
  const slots = writableSlots(path);
  if (slots.length === 0) return [];
  if (invoked.unknownList !== undefined) return [invoked.unknownList];
  return slots.flatMap((slot) => nativeArgumentAt(call, invoked.given, slot));
}

/** Only existing writable native positions are added; read-only imported siblings add nothing. */
function writableSlots(path: string | undefined): readonly number[] {
  if (path === undefined) return [];
  if (CHANGING_FUNCTIONS.has(path))
    return path === 'Reflect.set' ? [0, LIMIT.reflectSetReceiver] : [0];
  if (path === 'TextEncoder.prototype.encodeInto') return [1];
  return path === 'crypto.getRandomValues' || path === 'ReadableStreamBYOBReader.prototype.read'
    ? [0]
    : [];
}

/** Direct native clone arguments share the positive owner without relaxing imported identities. */
function nativeArgumentPath(value: Expression, reading: Reading): string | undefined {
  const imported =
    importedNativePath(value, reading) ??
    sourceNativePath(value, reading, nativeDescriptorValueSource);
  if (imported !== undefined) return imported;
  return nativeCallableSource(value).path?.join('.') === 'structuredClone'
    ? 'structuredClone'
    : undefined;
}

/** A per-reading source path cache cannot change the ordinary native callable classifier. */
export function importedNativePath(value: Expression, reading: Reading): string | undefined {
  const cache = PATHS.get(reading);
  if (cache === undefined) return undefined;
  if (cache.has(value)) return cache.get(value);
  const path = sourceNativePath(value, reading);
  cache.set(value, path);
  return path;
}

/** Whole constants and explicit selected exports form one finite source chain. */
function sourceNativePath(
  expression: Expression,
  reading: Reading,
  selectValue?: ValueSelector,
): string | undefined {
  let selected: Selection = { value: expression, keys: [] };
  let imported = false;
  const seen = new Set<Node | string>();
  while (seen.size < LIMIT.follows) {
    const key = selectionKey(selected);
    if (seen.has(key)) return undefined;
    seen.add(key);
    if (!('value' in selected)) imported = true;
    const path = selectedNativePath(selected);
    if (path !== undefined) return imported ? [...path, ...selected.keys].join('.') : undefined;
    const next = nextSelection(selected, reading, selectValue);
    if (next === undefined) return undefined;
    selected = next;
  }
  return undefined;
}

/** The original syntax node or selected import edge bounds one source chain. */
export function selectionKey(selected: Selection): Node | string {
  return 'value' in selected
    ? unwrapped(selected.value)
    : JSON.stringify([selected.from, selected.imported, selected.keys]);
}

/** Ordinary native identity is read only in each selected value's own lexical scope. */
function selectedNativePath(selected: Selection): readonly string[] | undefined {
  if (!('value' in selected)) return undefined;
  const value = unwrapped(selected.value);
  return nativeCallableSource(value).path ?? nativeRegExpSymbolPath(value);
}

/** One source step never evaluates a getter, helper result or mutable export. */
export function nextSelection(
  selected: Selection,
  reading: Reading,
  selectValue?: ValueSelector,
): Selection | undefined {
  if (!('value' in selected)) return selectedImport(selected, reading);
  const value = unwrapped(selected.value);
  return selectValue?.(value, selected.keys) ?? selectedValue(value, selected.keys);
}

/** Lexical binding and destructuring paths stay in the source node's own scope. */
function selectedValue(value: Expression, keys: readonly string[]): Selection | undefined {
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = frameMemberName(value);
    return key === undefined ? undefined : { value: value.expression, keys: [key, ...keys] };
  }
  if (!isIdentifier(value)) return undefined;
  const selected = frameBindingOf(value);
  if (selected !== undefined) {
    const { binding } = selected;
    if (!isVariableDeclaration(binding) || binding.initializer === undefined) return undefined;
    const statement = binding.parent.parent;
    return isVariableStatement(statement) &&
      /^const\b/u.test(statement.declarationList.getText(statement.getSourceFile()))
      ? { value: binding.initializer, keys: [...selected.keys, ...keys] }
      : undefined;
  }
  const imported = declaringOf(value)?.imported;
  return imported === undefined
    ? undefined
    : { imported, from: value.getSourceFile().fileName, keys };
}

/** Explicit unambiguous exports preserve their local name or reexport; opaque stars prove nothing. */
function selectedImport(selected: ImportSelection, reading: Reading): Selection | undefined {
  const file = reading.targetOf(selected.imported.specifier, selected.from);
  if (file === undefined || !isScript(file)) return undefined;
  const [first, ...rest] = selected.keys;
  const name = selected.imported.name === '*' ? first : selected.imported.name;
  if (name === undefined || name === 'export=') return undefined;
  const keys = selected.imported.name === '*' ? rest : selected.keys;
  const source = reading.parse(file);
  const exports = source.statements
    .flatMap((statement) => exportsOf(statement))
    .filter((each) => each.name === name);
  const only = exports.length === 1 ? exports[0] : undefined;
  if (
    only === undefined ||
    only.descriptor !== undefined ||
    only.whole === true ||
    (only.path?.length ?? 0) > 0
  )
    return undefined;
  if (only.imported !== undefined) return { imported: only.imported, from: file, keys };
  if (only.value !== undefined) return { value: only.value, keys };
  if (only.local === undefined) return undefined;
  const value = declaredName(source, name);
  if (value !== undefined) return { value, keys };
  const imported = importsIn(source).get(only.local);
  return imported === undefined ? undefined : { imported, from: file, keys };
}

/** Actual fixed native wrappers add candidates without replacing the ordinary callee's writes. */
function nativeInvocations(call: CallExpression): readonly NativeInvocation[] {
  const found: NativeInvocation[] = [
    { source: call.expression, given: call.arguments, receiver: undefined },
  ];
  const prefix = framedArgumentPrefix(call, call.arguments, LIMIT.arguments);
  if (!prefix.unknown && (prefix.alternatives?.length ?? 0) === 0)
    found.push(...borrowedInvocation(call, prefix.values));
  const bound = boundCallOf(call);
  if (bound !== undefined) {
    const captured = framedArgumentPrefix(bound.binding, bound.binding.arguments, LIMIT.arguments);
    if (!captured.unknown && (captured.alternatives?.length ?? 0) === 0)
      found.push({
        source: bound.source,
        given: [...captured.values.slice(1), ...call.arguments],
        receiver: captured.values[0],
      });
  }
  return [...found, ...receiverInvocations(call)];
}

/** Clone-only positive arguments leave the original generic invocation records intact. */
function cloneInvocations(call: CallExpression, reading: Reading): readonly NativeInvocation[] {
  const original = nativeInvocations(call);
  const tuples = original.flatMap((invoked): readonly NativeInvocation[] => {
    if (nativeArgumentPath(invoked.source, reading) !== 'structuredClone') return [];
    const given = cloneAppliedArguments(invoked, reading);
    return given === undefined
      ? []
      : [{ source: invoked.source, given, receiver: invoked.receiver }];
  });
  const found = [...original, ...tuples];
  const bound = boundCallOf(call);
  if (bound === undefined || nativeArgumentPath(bound.source, reading) !== 'structuredClone')
    return found;
  const captured = framedArgumentPrefix(
    bound.binding,
    bound.binding.arguments,
    LIMIT.cloneCaptured,
  );
  if (
    captured.unknown ||
    (captured.alternatives?.length ?? 0) > 0 ||
    captured.values.length < LIMIT.cloneCaptured
  )
    return found;
  return [
    ...found,
    {
      source: bound.source,
      given: captured.values.slice(1),
      receiver: captured.values[0],
    },
  ];
}

/** Applied-list replacements add selected transfer origins without widening the primary value. */
function cloneAppliedReplacements(
  call: CallExpression,
  invoked: NativeInvocation,
  reading: Reading,
): readonly Given[] {
  if (invoked.unknownList === undefined) return [];
  const found: Given[] = [];
  const pending: Selection[] = [{ value: invoked.unknownList, keys: [] }];
  const seen = new Set<Node | string>();
  while (pending.length > 0 && seen.size < LIMIT.follows) {
    const selected = pending.pop();
    if (selected === undefined) break;
    const key = selectionKey(selected);
    if (seen.has(key)) continue;
    seen.add(key);
    if ('value' in selected && selected.keys.length === 0) {
      const value = unwrapped(selected.value);
      if (isIdentifier(value)) found.push(...cloneTupleReplacements(call, value, reading, pending));
    }
    const next = cloneAppliedNext(selected, reading);
    if (next !== undefined) pending.push(next);
  }
  return found;
}

/** Only the options slot and its transfer member retain visible tuple writes beside the original. */
function cloneTupleReplacements(
  call: CallExpression,
  name: Identifier,
  reading: Reading,
  pending: Selection[],
): readonly Given[] {
  const path = ['1', 'transfer'];
  const found = membersGiven(name).flatMap((given): readonly Given[] => {
    const index = given.path[path.length];
    if (
      given.path.length > path.length &&
      (given.path.length !== path.length + 1 ||
        (index !== undefined &&
          (!/^(?:0|[1-9]\d*)$/u.test(index) || Number(index) >= LIMIT.arrayEnd)))
    )
      return [];
    const rest = afterMember(path, given.path);
    return rest === undefined ? [] : [{ value: given.value, keys: [...given.keys, ...rest] }];
  });
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isVariableDeclaration(variable)) return found;
  for (const given of assignedTo(variable, name)) {
    const keys = given.keys.filter((key): key is string => key !== undefined);
    const values =
      keys.length === given.keys.length
        ? framedSelectedValues(given.value, keys, given.value)
        : [given];
    for (const selected of values)
      found.push(...cloneAssignedTransfers(call, selected, reading, pending));
  }
  return found;
}

/** A selected whole-binding replacement keeps its tuple slots before its transfer field is read. */
function cloneAssignedTransfers(
  call: CallExpression,
  given: Given,
  reading: Reading,
  pending: Selection[],
): readonly Given[] {
  if (given.keys.length === 0) pending.push({ value: given.value, keys: [] });
  const args =
    given.keys.length === 0
      ? cloneAppliedArguments(
          { source: given.value, given: [], receiver: undefined, unknownList: given.value },
          reading,
        )
      : undefined;
  if (args === undefined) return [{ value: given.value, keys: [...given.keys, '1', 'transfer'] }];
  const forwarded = { source: given.value, given: args, nativePath: 'structuredClone' };
  return [
    ...cloneTransferSelections(call, forwarded),
    ...(transferWrites(call, forwarded) ?? [])
      .filter((value): value is Expression => isExpression(value))
      .map((value) => ({ value, keys: [] })),
  ];
}

/** Mutable list initializers add possible original slots beside their separately selected writes. */
function cloneAppliedNext(selected: Selection, reading: Reading): Selection | undefined {
  if ('value' in selected) {
    const value = unwrapped(selected.value);
    const variable = isIdentifier(value) ? declaringOf(value)?.variable : undefined;
    if (
      variable !== undefined &&
      isVariableDeclaration(variable) &&
      isIdentifier(variable.name) &&
      variable.initializer !== undefined
    )
      return { value: variable.initializer, keys: selected.keys };
  }
  return nextSelection(selected, reading);
}

/** A written applied tuple retains possible original slots without proving exposure was quiet. */
function cloneAppliedArguments(
  invoked: NativeInvocation,
  reading: Reading,
): readonly Expression[] | undefined {
  if (invoked.unknownList === undefined) return undefined;
  let selected: Selection = { value: invoked.unknownList, keys: [] };
  const seen = new Set<Node | string>();
  while (seen.size < LIMIT.follows) {
    const key = selectionKey(selected);
    if (seen.has(key)) return undefined;
    seen.add(key);
    if ('value' in selected && selected.keys.length === 0) {
      const value = nativeCallableSource(selected.value).source;
      if (isArrayLiteralExpression(value)) return value.elements;
    }
    const next = cloneAppliedNext(selected, reading);
    if (next === undefined) return undefined;
    selected = next;
  }
  return undefined;
}

/** A known receiver prefix survives unread later arguments beside the old full-argument records. */
export function receiverInvocations(call: CallExpression): readonly NativeInvocation[] {
  const bound = boundCallOf(call);
  return [
    ...borrowedReceivers(call),
    ...(bound === undefined ? [] : fixedReceiver(bound.binding, bound.source)),
  ];
}

/** Receiver-only candidates never infer the positions of later unread argument values. */
function borrowedReceivers(call: CallExpression): readonly NativeInvocation[] {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') return reflectedReceiver(call);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  const method = frameMemberName(callee);
  return method === 'call' || method === 'apply' ? fixedReceiver(call, callee.expression) : [];
}

/** A native Reflect.apply prefix selects its target and actual receiver before the applied list. */
function reflectedReceiver(call: CallExpression): readonly NativeInvocation[] {
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  const [source, receiver] = prefix.values;
  return source === undefined ||
    receiver === undefined ||
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0
    ? []
    : [{ source, receiver, given: [] }];
}

/** Call, apply and an invoked bind all capture the actual receiver in their first fixed slot. */
function fixedReceiver(call: CallExpression, source: Expression): readonly NativeInvocation[] {
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  const receiver = prefix.values[0];
  return receiver === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
    ? []
    : [{ source, receiver, given: [] }];
}

/** A selected call target or applied list keeps the same native writable argument positions. */
function borrowedInvocation(
  call: CallExpression,
  given: readonly Expression[],
): readonly NativeInvocation[] {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const [source, receiver, list] = given;
    return source === undefined || list === undefined
      ? []
      : [applied(call, source, list, receiver)];
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  const method = frameMemberName(callee);
  if (method === 'call')
    return [{ source: callee.expression, given: given.slice(1), receiver: given[0] }];
  if (method !== 'apply') return [];
  const list = given[1];
  return [
    list === undefined
      ? { source: callee.expression, given: [], receiver: given[0] }
      : applied(call, callee.expression, list, given[0]),
  ];
}

/** Opaque applied lists retain possible output holders without acquiring a negative proof. */
function applied(
  call: CallExpression,
  source: Expression,
  list: Expression,
  receiver: Expression | undefined,
): NativeInvocation {
  const given = framedAppliedArguments(call, list);
  return given === undefined
    ? { source, given: [], receiver, unknownList: list }
    : { source, given, receiver };
}
