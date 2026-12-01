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
import { frameBindingOf } from './framed-bindings.ts';
import { framedHeldValues } from './framed-held-members.ts';

const LIMIT = 2048;

/** A saved callable alias preserves its initializer's original read time and lexical binding. */
export function regexpCapturedCallback(expression: Expression, fn: Answering): boolean {
  const pending = [expression];
  const seen = new Set<Node>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    const original: Node = value;
    if (original === fn) return true;
    if (seen.has(value)) continue;
    seen.add(value);
    if (seen.size > LIMIT) return true;
    if (!isIdentifier(value)) continue;
    pending.push(...aliasSources(value));
  }
  return false;
}

/** Const aliases are read at their initializer; mutable bindings retain reaching source writes. */
function aliasSources(value: Identifier): readonly Expression[] {
  const selected = frameBindingOf(value);
  if (
    selected === undefined ||
    selected.keys.length > 0 ||
    !isVariableDeclaration(selected.binding)
  )
    return [];
  const binding = selected.binding;
  const initial = binding.initializer === undefined ? undefined : unwrapped(binding.initializer);
  if (
    initial !== undefined &&
    isIdentifier(initial) &&
    isVariableDeclarationList(binding.parent) &&
    /^const\b/u.test(binding.parent.getText(binding.getSourceFile()))
  )
    return [initial];
  const held = framedHeldValues(value, [], value);
  if (held === undefined) return [];
  const candidates = held.initial === undefined ? held.held : [held.initial, ...held.held];
  return candidates.flatMap((candidate) => (candidate.keys.length === 0 ? [candidate.value] : []));
}
