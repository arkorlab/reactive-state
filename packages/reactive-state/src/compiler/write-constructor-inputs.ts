import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isComputedPropertyName,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  type NewExpression,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedAppliedPrefix, framedArgumentPrefix } from './framed-keys.ts';
import { isUnreadRest, literalMember } from './middleware-rest-copies.ts';
import { takenApart } from './write-binding-paths.ts';
import { type Given, memberName } from './write-declarations.ts';
import { type Invocation, sameNode } from './write-handed-formals.ts';

/** A large spread keeps defaults beyond its proved prefix possible. */
const DEFAULT_PREFIX = 16;

/** A constructor's fixed argument prefix and the first position a spread may supply. */
export interface ConstructorInputs {
  readonly site: CallExpression | NewExpression;
  readonly given: readonly Expression[];
  readonly unknownFrom?: number | undefined;
}

/** The fixed argument prefix of a direct, bound or reflected construction. */
export function constructionInputs(
  site: CallExpression | NewExpression,
  invocation: Invocation,
): ConstructorInputs {
  if (isCallExpression(site)) return reflectedInputs(site, invocation.actuals);
  if (invocation.callee === site.expression) return writtenInputs(site);
  return fixedInputs(site, invocation.actuals);
}

/** Arguments known to land before the first unresolved position. */
function fixedInputs(
  site: ConstructorInputs['site'],
  actuals: Invocation['actuals'],
): ConstructorInputs {
  const spread = actuals.findIndex((actual) => actual.spread);
  const fixed = spread === -1 ? actuals : actuals.slice(0, spread);
  return { site, given: fixed.map(({ value }) => value), unknownFrom: actuals[spread]?.index };
}

/** A quiet fixed spread supplies its written positions, even for destructured defaults. */
export function writtenInputs(site: CallExpression | NewExpression): ConstructorInputs {
  const given = site.arguments ?? [];
  if (given.every((argument) => !isSpreadElement(argument))) return { site, given };
  return prefixInputs(site, framedArgumentPrefix(site, given, DEFAULT_PREFIX));
}

/** The argument list is consumed after `newTarget` is evaluated. Aliased lists stay unknown. */
function reflectedInputs(site: CallExpression, actuals: Invocation['actuals']): ConstructorInputs {
  const list = site.arguments[1];
  const applied = actuals.findIndex(({ node }) => sameNode(node, list));
  const bound = fixedInputs(site, applied === -1 ? actuals : actuals.slice(0, applied));
  if (bound.unknownFrom !== undefined) return bound;
  if (list === undefined || !isArrayLiteralExpression(unwrapped(list)))
    return { ...bound, unknownFrom: bound.given.length };
  const own = prefixInputs(site, framedAppliedPrefix(site, list, DEFAULT_PREFIX));
  return {
    site,
    given: [...bound.given, ...own.given],
    unknownFrom: own.unknownFrom === undefined ? undefined : bound.given.length + own.unknownFrom,
  };
}

/** Keep only proved positions, allowing defaults past a bounded or unknown prefix. */
function prefixInputs(
  site: ConstructorInputs['site'],
  prefix: ReturnType<typeof framedArgumentPrefix>,
): ConstructorInputs {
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

interface DefaultOrigin {
  readonly initializer: Expression;
  readonly value: Expression;
}

const DEFAULT_ORIGINS = new WeakMap<ParameterDeclaration, Map<string, readonly DefaultOrigin[]>>();
const DATA_OBJECTS = new WeakMap<ObjectLiteralExpression, boolean>();

/** Each default relevant to a binding, with only its selected literal members where known. */
export function constructorDefaultOrigins(
  parameter: ParameterDeclaration,
  name: string,
): readonly DefaultOrigin[] {
  const byName = DEFAULT_ORIGINS.get(parameter) ?? new Map<string, readonly DefaultOrigin[]>();
  const cached = byName.get(name);
  if (cached !== undefined) return cached;
  const { defaults, keys } = takenApart(parameter.name, name, 'unknown');
  const candidates =
    parameter.initializer === undefined
      ? defaults
      : [...defaults, { value: parameter.initializer, keys }];
  const origins = candidates.map((given) => {
    const value = defaultMember(given);
    return { initializer: given.value, value };
  });
  byName.set(name, origins);
  DEFAULT_ORIGINS.set(parameter, byName);
  return origins;
}

/** Follow literal data only; an unresolved path keeps the entire possible default. */
function defaultMember({ value, keys }: Given): Expression {
  let selected = value;
  for (const key of keys) {
    const holder = unwrapped(selected);
    if (key === undefined || !ordinaryData(holder)) return value;
    const member = literalMember(holder, key, undefined, 0);
    if (member === undefined || isUnreadRest(member)) return value;
    selected = member;
  }
  return selected;
}

/** An earlier property read may run a getter, so require an ordinary data holder. */
function ordinaryData(value: Expression): boolean {
  if (isArrayLiteralExpression(value)) return true;
  if (!isObjectLiteralExpression(value)) return false;
  const cached = DATA_OBJECTS.get(value);
  if (cached !== undefined) return cached;
  const data = value.properties.every((property) => {
    if (isShorthandPropertyAssignment(property)) return true;
    if (!isPropertyAssignment(property) || isComputedPropertyName(property.name)) return false;
    const name = memberName(property.name);
    return name !== undefined && name !== '__proto__';
  });
  DATA_OBJECTS.set(value, data);
  return data;
}
