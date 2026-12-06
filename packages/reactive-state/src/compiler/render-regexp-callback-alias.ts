import {
  type Expression,
  type Identifier,
  type Node,
  isIdentifier,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { literalArrayElements } from './framed-array-slots.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedHeldValues, type Held } from './framed-held-members.ts';
import { literalKeyedReading } from './framed-nested-selections.ts';
import { framedObjectSources } from './framed-object-members.ts';

const LIMIT = 2048;

/** A saved callable alias preserves its initializer's original read time and lexical binding. */
export function regexpCapturedCallback(expression: Expression, fn: Answering): boolean {
  const pending: Held[] = [{ value: expression, keys: [] }];
  const seen = new Map<Node, Set<string>>();
  let visited = 0;
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { keys } = next;
    const value = unwrapped(next.value);
    const original: Node = value;
    if (original === fn && keys.length === 0) return true;
    const path = JSON.stringify(keys);
    const paths = seen.get(value) ?? new Set<string>();
    if (paths.has(path)) continue;
    seen.set(value, paths.add(path));
    visited += 1;
    if (visited > LIMIT) return true;
    pending.push(...(isIdentifier(value) ? aliasSources(value, keys) : memberSources(value, keys)));
  }
  return false;
}

/** Const aliases are read at their initializer; mutable bindings retain reaching source writes. */
function aliasSources(value: Identifier, keys: readonly string[]): readonly Held[] {
  const selected = frameBindingOf(value);
  if (selected === undefined || !isVariableDeclaration(selected.binding)) return [];
  const binding = selected.binding;
  const initial = binding.initializer === undefined ? undefined : unwrapped(binding.initializer);
  if (
    initial !== undefined &&
    isIdentifier(initial) &&
    isVariableDeclarationList(binding.parent) &&
    /^const\b/u.test(binding.parent.getText(binding.getSourceFile()))
  )
    return [{ value: initial, keys: [...selected.keys, ...keys] }];
  const held = framedHeldValues(value, keys, value);
  if (held === undefined) return [];
  return held.initial === undefined ? held.held : [held.initial, ...held.held];
}

/** Destructured literals select the written member before asking what callback it holds. */
function memberSources(value: Expression, keys: readonly string[]): readonly Held[] {
  if (keys.length === 0) return [];
  const array = literalKeyedReading(value, keys);
  if (array === undefined) return framedObjectSources(value, keys) ?? [];
  const { value: source, index, keys: remaining } = array;
  const entry = literalArrayElements(source)?.[index];
  return entry === undefined ? [] : [{ value: entry, keys: remaining }];
}
