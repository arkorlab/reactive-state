import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isForOfStatement,
  isIdentifier,
  isOmittedExpression,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { type AssignedFrameSource, iteratedFrameSources } from './framed-assignment-patterns.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldFields, framedHeldValues, type Held } from './framed-held-members.ts';
import { possibleKey } from './framed-mutator-keys.ts';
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
    sources.push(...eventAliasWrites(alias, point, values).map((source) => ({ ...source, point })));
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
function eventAliasElements(alias: Identifier, value: Expression): readonly AssignedFrameSource[] {
  const original = unwrapped(value);
  if (!isArrayLiteralExpression(original)) return iteratedFrameSources(original);
  const sources: AssignedFrameSource[] = [];
  let opaque = false;
  for (const [index, element] of original.elements.entries()) {
    if (isOmittedExpression(element)) continue;
    if (isSpreadElement(element)) {
      opaque = true;
      sources.push(...iteratedFrameSources(element.expression));
    } else {
      sources.push(opaque ? { value: element, keys: [] } : { value: alias, keys: [String(index)] });
    }
  }
  return sources;
}

/** Writes can supply array members beyond the literal's positions or under an opaque key. */
function eventAliasWrites(
  alias: Identifier,
  point: Expression,
  values: readonly Held[],
): readonly AssignedFrameSource[] {
  if (
    values.every((each) => each.keys.length > 0 || !isArrayLiteralExpression(unwrapped(each.value)))
  )
    return [];
  const fields = framedHeldFields(alias, point);
  if (fields === undefined) return [];
  const sources = [...fields.unknown];
  for (const key of fields.names) {
    if (possibleKey(key, undefined)) sources.push({ value: alias, keys: [key] });
  }
  return sources;
}
