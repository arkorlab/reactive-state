import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isForOfStatement,
  isIdentifier,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { iteratedFrameSources } from './framed-assignment-patterns.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedAssignedSources } from './framed-writes.ts';

/** Original lexical writes supply positive Event candidates at the identifier's actual read. */
export function eventAssignedAnswers(name: Identifier): readonly Expression[] {
  const answers: Expression[] = [];
  for (const { value, keys } of framedAssignedSources(name)) {
    for (const selected of framedSelectedValues(value, keys, name)) {
      if (selected.keys.length === 0) answers.push(selected.value);
    }
  }
  answers.push(...eventIterationAnswers(name));
  return answers;
}

/** A loop declaration selects possible values from its original iterable. */
function eventIterationAnswers(name: Identifier): readonly Expression[] {
  const selected = frameBindingOf(name);
  if (selected === undefined) return [];
  const declaration = selected.binding;
  if (
    !isVariableDeclaration(declaration) ||
    !isVariableDeclarationList(declaration.parent) ||
    !isForOfStatement(declaration.parent.parent)
  )
    return [];
  const answers: Expression[] = [];
  const iterable = declaration.parent.parent.expression;
  const sources = eventIterableSources(iterable);
  for (const source of sources) {
    const values = framedSelectedValues(
      source.value,
      [...source.keys, ...selected.keys],
      source.point,
    );
    for (const value of values) {
      if (value.keys.length === 0) answers.push(value.value);
    }
  }
  return answers;
}

/** Whole iterable aliases retain values that can reach the loop. */
function eventIterableSources(iterable: Expression) {
  const sources = iteratedFrameSources(iterable).map((source) => ({ ...source, point: iterable }));
  const seen = new Set<Expression>();
  const pending = [{ alias: iterable, point: iterable }];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const { alias, point } = item;
    if (!isIdentifier(alias) || seen.has(alias)) continue;
    seen.add(alias);
    const binding = frameBindingOf(alias);
    if (binding?.keys.length !== 0 || !isVariableDeclaration(binding.binding)) continue;
    const values = eventHeldValues(alias, point);
    for (const value of values) {
      if (value.keys.length > 0) continue;
      sources.push(
        ...eventAliasElements(alias, value.value).map((source) => ({ ...source, point })),
      );
      pending.push({ alias: value.value, point: eventCapturePoint(value.value, point) });
    }
    const initial = binding.binding.initializer;
    if (initial !== undefined && isIdentifier(initial))
      pending.push({ alias: initial, point: initial });
  }
  return sources;
}

/** An identifier on an assignment's right reads its value at that occurrence. */
function eventCapturePoint(value: Expression, point: Expression): Expression {
  return isIdentifier(value) ? value : point;
}

/** Only whole values can provide the iterable held by an alias. */
function eventHeldValues(alias: Identifier, point: Expression) {
  const held = framedHeldValues(alias, [], point);
  return [...(held?.held ?? []), ...(held?.initial === undefined ? [] : [held.initial])];
}

/** Known positions retain the alias so member writes are read at the loop. */
function eventAliasElements(alias: Identifier, value: Expression) {
  const original = unwrapped(value);
  if (
    !isArrayLiteralExpression(original) ||
    original.elements.some((element) => isSpreadElement(element))
  )
    return iteratedFrameSources(original);
  return original.elements.map((_, index) => ({ value: alias, keys: [String(index)] }));
}
