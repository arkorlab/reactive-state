import {
  type CallExpression,
  type Expression,
  isSpreadElement,
  type NewExpression,
} from 'typescript/ast';

import { framedArgumentPrefix } from './framed-keys.ts';
import type { Invocation } from './write-handed-formals.ts';

/** A large spread keeps defaults beyond its proved prefix possible. */
const DEFAULT_PREFIX = 16;

/** A constructor's fixed argument prefix and the first position a spread may supply. */
export interface ConstructorInputs {
  readonly site: CallExpression | NewExpression;
  readonly given: readonly Expression[];
  readonly unknownFrom?: number | undefined;
}

/** The fixed argument prefix of a direct or bound construction. */
export function constructionInputs(
  site: CallExpression | NewExpression,
  invocation: Invocation,
): ConstructorInputs {
  if (invocation.callee === site.expression) return writtenInputs(site);
  const spread = invocation.actuals.findIndex((actual) => actual.spread);
  const fixed = spread === -1 ? invocation.actuals : invocation.actuals.slice(0, spread);
  return {
    site,
    given: fixed.map(({ value }) => value),
    unknownFrom: invocation.actuals[spread]?.index,
  };
}

/** A quiet fixed spread supplies its written positions, even for destructured defaults. */
export function writtenInputs(site: CallExpression | NewExpression): ConstructorInputs {
  const given = site.arguments ?? [];
  if (given.every((argument) => !isSpreadElement(argument))) return { site, given };
  const prefix = framedArgumentPrefix(site, given, DEFAULT_PREFIX);
  const count = prefix.knownLength ?? prefix.values.length;
  return {
    site,
    given: prefix.values.slice(0, count),
    unknownFrom:
      count === DEFAULT_PREFIX || prefix.unknown || prefix.alternatives !== undefined
        ? count
        : undefined,
  };
}
