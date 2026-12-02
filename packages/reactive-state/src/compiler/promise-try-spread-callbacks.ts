import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isExpression,
  isIdentifier,
  isVariableDeclaration,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { receiverSources } from './receiver-sources.ts';
import { callableAnswers } from './write-call-returns.ts';

const TRY: ReadonlySet<string> = new Set(['Promise.try']);

/** An unresolved source-known spread can supply the callback as one of its written elements. */
export function trySpreadCallbacks(call: CallExpression): readonly Expression[] {
  if (!framedNativeConstructor(call.expression, TRY)) return [];
  return call.arguments.flatMap((argument) => {
    if (!isSpreadElement(argument)) return [argument];
    const source = unwrapped(argument.expression);
    const values = isCallExpression(source)
      ? functionSources(source.expression).functions.flatMap((fn) => callableAnswers(fn))
      : [source];
    return values.flatMap((value) => receiverSources(value, [undefined]).filter(isExpression));
  });
}

/** A single source-written literal tuple retains possible original callback arguments. */
export function trySpreadFrames(call: CallExpression): readonly (readonly Expression[])[] {
  if (!framedNativeConstructor(call.expression, TRY) || call.arguments.length !== 1) return [];
  const spread = call.arguments[0];
  if (spread === undefined || !isSpreadElement(spread)) return [];
  const found: (readonly Expression[])[] = [];
  const seen = new Set<Expression>();
  const pending = [spread.expression];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (isArrayLiteralExpression(value)) {
      if (!value.elements.some((element) => isSpreadElement(element))) found.push(value.elements);
    } else pending.push(...tupleSources(value));
  }
  return found;
}

/** Whole lexical aliases and source-known helper answers retain their written tuples. */
function tupleSources(value: Expression): readonly Expression[] {
  if (isCallExpression(value))
    return functionSources(value.expression).functions.flatMap((fn) => callableAnswers(fn));
  if (!isIdentifier(value)) return [];
  const binding = frameBindingOf(value);
  const initial =
    binding?.keys.length === 0 && isVariableDeclaration(binding.binding)
      ? binding.binding.initializer
      : undefined;
  const assigned = framedAssignedSources(value).flatMap((item) =>
    item.keys.length === 0 ? [item.value] : [],
  );
  return initial === undefined ? assigned : [initial, ...assigned];
}
