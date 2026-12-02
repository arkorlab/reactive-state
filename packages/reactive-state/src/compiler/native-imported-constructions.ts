import {
  type CallExpression,
  type Expression,
  type NewExpression,
  isExpression,
} from 'typescript/ast';

import { declaredName } from './cross-declarations.ts';
import { exportedValue } from './cross-exports.ts';
import { followed } from './cross-write-origins.ts';
import type { Held, WriteReading } from './cross-write-types.ts';
import { receiverSources } from './receiver-sources.ts';
import {
  regexpConstructionAnswers,
  regexpConstructionSelections,
} from './render-regexp-construction-returns.ts';
import { isScript } from './typescript.ts';
import { heldByValue } from './write-origins.ts';

const LIMIT = 2048;
interface NativeConstructionSource {
  readonly value: Expression;
  readonly keys: readonly string[];
}

/** Original imported constructor sources retain their actual call and selected result path. */
export function nativeImportedConstructions(
  call: NewExpression | CallExpression,
  keys: readonly string[],
  reading: WriteReading | undefined,
  target: Expression,
): readonly NativeConstructionSource[] | undefined {
  if (reading === undefined) return [];
  const found: NativeConstructionSource[] = [];
  const state = { visits: 0 };
  const from = call.getSourceFile().fileName;
  for (const edge of heldByValue(target, [])) {
    state.visits += 1;
    if (state.visits > LIMIT) return undefined;
    const sources = followed(edge, from, { reading, seen: new Set() });
    if (!appendSources(sources, { call, keys, reading, found, state })) return undefined;
  }
  return found;
}

interface SourceContext {
  readonly call: NewExpression | CallExpression;
  readonly keys: readonly string[];
  readonly reading: WriteReading;
  readonly found: NativeConstructionSource[];
  readonly state: { visits: number };
}

/** Bounded imported selections retain their original exported target expressions. */
function appendSources(sources: readonly Held[], context: SourceContext): boolean {
  const { call, keys, reading, found, state } = context;
  for (const source of sources) {
    state.visits += 1;
    if (state.visits > LIMIT) return false;
    if (!isScript(source.holder)) continue;
    const file = reading.parse(source.holder);
    const value = declaredName(file, source.name) ?? exportedValue(file, source.name);
    if (value === undefined) continue;
    const selected = receiverSources(value, source.path).filter(isExpression);
    for (const target of selected) {
      state.visits += 1;
      if (state.visits > LIMIT) return false;
      const answers = constructionAnswers(call, keys, target);
      if (answers === undefined || found.length + answers.length > LIMIT) return false;
      found.push(...answers);
    }
  }
  return true;
}

/** Each selected answer remains attached to the original returned syntax and source path. */
function constructionAnswers(
  call: NewExpression | CallExpression,
  keys: readonly string[],
  target: Expression,
): readonly NativeConstructionSource[] | undefined {
  if (keys.length === 0) {
    const answers = regexpConstructionAnswers(call, target);
    return answers?.map((value) => ({ value, keys: [] }));
  }
  const selected = regexpConstructionSelections(call, keys, target);
  if (selected === undefined || selected.some((source) => source.keys.includes(undefined)))
    return undefined;
  return selected.map((source) => {
    const result: NativeConstructionSource = {
      value: source.value,
      keys: source.keys as readonly string[],
    };
    return result;
  });
}
