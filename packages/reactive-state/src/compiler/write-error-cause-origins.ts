import { type Expression, isCallExpression } from 'typescript/ast';

import { framedAggregateError } from './framed-aggregate-errors.ts';
import { framedErrorCauseSources } from './framed-error-causes.ts';
import { STANDARD_ERRORS } from './local-type-utility-readings.ts';
import { containedContext, heldByCall, shiftedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

const ERRORS: ReadonlySet<string> = new Set([...STANDARD_ERRORS, 'AggregateError']);
type Scene = Parameters<typeof containedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** A selected native Error cause keeps its payload's original holder and remaining member path. */
export function heldByErrorCause(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  const aggregate = heldByAggregateErrors(value, path, scene, held);
  if (aggregate !== undefined) return aggregate;
  const sources = framedErrorCauseSources(value, path, ERRORS);
  if (sources === undefined) return undefined;
  const prior = isCallExpression(value) ? heldByCall(value, path, scene, held) : [];
  return [
    ...prior,
    ...sources.flatMap((source) => {
      const consumed = Math.max(0, path.length - source.keys.length);
      const context = shiftedContext(containedContext(scene), consumed);
      return held(source.value, source.keys, context);
    }),
  ];
}

/** A selected errors entry retains the original iterable element across both fresh shells. */
function heldByAggregateErrors(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  const sources: { readonly value: Expression; readonly keys: readonly string[] }[] = [];
  framedAggregateError(value, { made: false, keys: path }, ERRORS, (each, _made, keys) => {
    sources.push({ value: each, keys });
    return false;
  });
  if (sources.length === 0) return undefined;
  const prior = isCallExpression(value) ? heldByCall(value, path, scene, held) : [];
  return [
    ...prior,
    ...sources.flatMap((source) => {
      const remaining = Math.max(0, path.length - 2);
      const prefix = Math.max(0, source.keys.length - remaining);
      const context = shiftedContext(containedContext(scene), 2, prefix);
      return held(source.value, source.keys, context);
    }),
  ];
}
