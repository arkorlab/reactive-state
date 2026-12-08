import {
  type CallExpression,
  type Expression,
  type Node,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { eventHelperAnswers } from './event-helper-returns.ts';
import { selectedError } from './framed-array-selections.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedInstalledMethods } from './framed-collection-prototypes.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldFields } from './framed-held-members.ts';
import { DEFAULT_ITERATOR, iteratorMemberName } from './framed-iterator-guards.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor, framedSourceValues } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { regexpAssignments } from './render-regexp-assignments.ts';

interface Selection {
  readonly value: Expression;
  readonly keys: readonly (string | undefined)[];
}
const SETS: ReadonlySet<string> = new Set(['Set']);
const MAPS: ReadonlySet<string> = new Set(['Map']);
const METHODS: ReadonlySet<string> = new Set([DEFAULT_ITERATOR, 'entries', 'keys', 'values']);

/** Original next-result payloads retain possible native collection values without choosing a cursor. */
export function regexpIteratorSelections(
  expression: Expression,
  keys: Selection['keys'],
): readonly Selection[] | undefined {
  const selected = memberSelection(expression, keys);
  if (selected.keys[0] !== 'value' || !isCallExpression(selected.value)) return [];
  const next = unwrapped(selected.value.expression);
  if (
    (!isPropertyAccessExpression(next) && !isElementAccessExpression(next)) ||
    frameMemberName(next) !== 'next'
  )
    return [];
  const at = selected.value;
  const sources = originalValues(next.expression);
  if (sources.some((source) => writtenIteratorMember(source, 'next', at))) return undefined;
  const found: Selection[] = [];
  for (const source of sources) {
    const values = iteratorValues(source, selected.keys.slice(1), selected.value);
    if (values === undefined) return undefined;
    found.push(...values);
  }
  return found;
}

/** An installed or possibly replaced method cannot prove the original native iterator payload. */
function writtenIteratorMember(receiver: Expression, key: string, at: CallExpression): boolean {
  const value = unwrapped(receiver);
  if (!isIdentifier(value)) return false;
  const fields = framedHeldFields(value, at);
  return fields !== undefined && (fields.names.has(key) || fields.unknown.length > 0);
}

/** Member selections keep the original await and next-call boundaries. */
function memberSelection(expression: Expression, tail: Selection['keys']): Selection {
  let value = unwrapped(expression);
  const keys = [...tail];
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    keys.unshift(frameMemberName(value));
    value = unwrapped(value.expression);
  }
  return { value, keys };
}

/** A finite source walk retains native acquisition and collection aliases without synthetic nodes. */
function originalValues(input: Expression): readonly Expression[] {
  const pending = [input];
  const seen = new Set<Expression>();
  const found: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    found.push(value);
    pending.push(...(framedSourceValues(value) ?? []));
    if (isCallExpression(value)) pending.push(...eventHelperAnswers(value));
    if (!isIdentifier(value)) continue;
    const initial = initializerOf(value);
    if (initial !== undefined) pending.push(initial);
    pending.push(
      ...regexpAssignments(value)
        .filter((each) => each.keys.length === 0)
        .map((each) => each.value),
    );
  }
  return found;
}

/** Source-known native acquisition names preserve only their payload or entry slot. */
function iteratorValues(
  expression: Expression,
  keys: Selection['keys'],
  capture: CallExpression,
): readonly Selection[] | undefined {
  if (!isCallExpression(expression)) return [];
  const member = unwrapped(expression.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return [];
  const method = iteratorMemberName(member);
  if (method === undefined || !METHODS.has(method)) return [];
  if (writtenIteratorMember(member.expression, method, expression)) return undefined;
  const found: Selection[] = [];
  for (const collection of originalValues(member.expression)) {
    const values = collectionValues(collection, method, keys, capture);
    if (values === undefined) return undefined;
    found.push(...values);
  }
  return found;
}

/** Array keys are numeric, Set entries duplicate their payload, and Map entries select a slot. */
function collectionValues(
  collection: Expression,
  method: string,
  keys: Selection['keys'],
  capture: CallExpression,
): readonly Selection[] | undefined {
  if (isArrayLiteralExpression(collection)) {
    if (framedInstalledMethods(capture.getSourceFile(), 'Array', method).length > 0)
      return undefined;
    if (method === 'keys') return [];
    const tail = method === 'entries' ? entryTail(keys, ['1']) : keys;
    return tail === undefined ? [] : iterableValues(collection, tail, capture);
  }
  return nativeCollectionValues(collection, method, keys, capture);
}

/** Native collection construction retains its original consumed iterable argument. */
function nativeCollectionValues(
  collection: Expression,
  method: string,
  keys: Selection['keys'],
  capture: CallExpression,
): readonly Selection[] | undefined {
  if (!isNewExpression(collection)) return [];
  const set = framedNativeConstructor(collection.expression, SETS);
  if (!set && !framedNativeConstructor(collection.expression, MAPS)) return [];
  if (framedInstalledMethods(capture.getSourceFile(), set ? 'Set' : 'Map', method).length > 0)
    return undefined;
  const prefix = framedArgumentPrefix(collection, collection.arguments ?? [], 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const input = prefix.values[0];
  if (input === undefined) return [];
  if (set) {
    const tail = method === 'entries' ? entryTail(keys, ['0', '1']) : keys;
    return tail === undefined ? [] : iterableValues(input, tail, capture);
  }
  return mapValues(input, method, keys, capture);
}

/** An entry pair is a fresh array unless a possible payload slot is selected. */
function entryTail(
  keys: Selection['keys'],
  slots: readonly string[],
): Selection['keys'] | undefined {
  return keys.length > 0 && (keys[0] === undefined || slots.includes(keys[0]))
    ? keys.slice(1)
    : undefined;
}

/** Native source arrays retain one element boundary and leave contained Promise calls wrapped. */
function iterableValues(
  input: Expression,
  keys: Selection['keys'],
  capture: CallExpression,
): readonly Selection[] | undefined {
  const found: Selection[] = [];
  const seen = new Map<Expression, Map<Node | undefined, Set<string>>>();
  const limits = { sources: 2048 } as const;
  const budget = { checked: 0, overflow: false };
  selectedError(
    input,
    undefined,
    {
      error: (value, path = []) => {
        budget.checked += 1;
        budget.overflow ||= budget.checked > limits.sources;
        if (!budget.overflow) found.push({ value, keys: [...path, ...keys] });
        return budget.overflow;
      },
      typed: () => false,
      sources: (reading) => {
        budget.checked += 1;
        budget.overflow ||= budget.checked > limits.sources;
        if (budget.overflow) return [];
        const times = seen.get(reading.value) ?? new Map<Node | undefined, Set<string>>();
        const paths = times.get(reading.capture) ?? new Set<string>();
        const query = JSON.stringify([reading.index, reading.keys, reading.start, reading.end]);
        if (paths.has(query)) return [];
        paths.add(query);
        times.set(reading.capture, paths);
        seen.set(reading.value, times);
        return framedSourceValues(reading.value) ?? [];
      },
    },
    capture,
  );
  return budget.overflow ? undefined : found;
}

/** Every possible Map entry preserves its selected key or value without predicting order. */
function mapValues(
  input: Expression,
  method: string,
  keys: Selection['keys'],
  capture: CallExpression,
): readonly Selection[] | undefined {
  const entries = iterableValues(input, [], capture);
  if (entries === undefined) return undefined;
  const paired = method === 'entries' || method === DEFAULT_ITERATOR;
  const tail = paired ? entryTail(keys, ['0', '1']) : keys;
  if (tail === undefined) return [];
  const slots = mapSlots(method, keys);
  const found: Selection[] = [];
  for (const entry of entries) {
    const path = entry.keys.filter((key): key is string => key !== undefined);
    if (path.length !== entry.keys.length) return undefined;
    for (const slot of slots) {
      const selectedValues = framedSelectedValues(entry.value, [...path, slot], capture);
      for (const selected of selectedValues) {
        found.push({ value: selected.value, keys: [...selected.keys, ...tail] });
      }
    }
  }
  return found;
}

/** A selected pair slot stays distinct from direct key or value iteration. */
function mapSlots(method: string, keys: Selection['keys']): readonly string[] {
  if (method !== 'entries' && method !== DEFAULT_ITERATOR) return [method === 'keys' ? '0' : '1'];
  const slot = keys[0];
  return slot === undefined ? ['0', '1'] : [slot];
}
