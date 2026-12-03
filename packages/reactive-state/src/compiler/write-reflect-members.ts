import {
  type CallExpression,
  type Expression,
  isComputedPropertyName,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isStringLiteral,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { memberName } from './write-member-names.ts';

/** Native reflected data installations retain their actual receiver and raw supplied value. */

const SET = new Set(['Reflect.set']);
const SLOTS = { receiver: 3, count: 4 } as const;

interface ReflectedMember {
  readonly target: Expression;
  readonly lookup: Expression;
  readonly key: string | undefined;
  readonly value: Expression;
}

/** A reflected write on the instance can select its setter on a distinct lookup object. */
export interface ReflectedSetterSite {
  readonly operation: CallExpression;
  readonly key: string | undefined;
  readonly lookup?: Expression;
}

interface ReflectedFieldWrite {
  readonly keys: readonly (string | undefined)[];
  readonly value: Expression;
  readonly target?: ReflectedSetterSite;
}

/** Fixed native wrapper frames keep receiver omission distinct from an explicit undefined. */
function setArguments(call: CallExpression): readonly Expression[] | undefined {
  if (callsSet(call.expression))
    return argumentPrefix(call, call.arguments, SLOTS.count + 1)?.slice(1);
  const native = framedNativeArguments(call, SET);
  if (native !== undefined && !native.constructed && native.args !== undefined)
    return argumentPrefix(call, native.args);
  const bound = boundCallOf(call);
  if (bound === undefined || !framedNativeConstructor(bound.source, SET)) return undefined;
  const captured = argumentPrefix(bound.binding, bound.binding.arguments, SLOTS.count + 1);
  if (captured === undefined) return undefined;
  const fixed = captured.slice(1);
  if (fixed.length >= SLOTS.count) return fixed.slice(0, SLOTS.count);
  const supplied = argumentPrefix(call, call.arguments, SLOTS.count - fixed.length);
  return supplied === undefined ? undefined : [...fixed, ...supplied].slice(0, SLOTS.count);
}

/** Native call's ignored this argument precedes all four reflected setter slots. */
function callsSet(expression: Expression): boolean {
  const value = unwrapped(expression);
  return (
    (isPropertyAccessExpression(value) || isElementAccessExpression(value)) &&
    frameMemberName(value) === 'call' &&
    framedNativeConstructor(value.expression, SET)
  );
}

/** An unresolved spread cannot establish a new receiver or installed source position. */
function argumentPrefix(
  call: CallExpression,
  given: readonly Expression[],
  limit: number = SLOTS.count,
): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, given, limit);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/** The fourth argument, when supplied, receives the data instead of the first target. */
function receiverOf(given: readonly Expression[]): Expression | undefined {
  return given.length > SLOTS.receiver ? given[SLOTS.receiver] : given[0];
}

/**
 * The object `Reflect.set` looks a setter up on where it is handed a receiver apart from it: its
 * target, which a setter found there runs on the receiver; none where it is handed no receiver.
 */
export function reflectedSetLookup(call: CallExpression): Expression | undefined {
  const given = setArguments(call);
  return given !== undefined && given.length > SLOTS.receiver ? given[0] : undefined;
}

/** The incoming receiver excludes only this invocation's installation in its write query. */
export function reflectedSetReceiver(call: CallExpression): Expression | undefined {
  const given = setArguments(call);
  return given === undefined ? undefined : receiverOf(given);
}

/** A native `Reflect.set`'s fixed slots: its target, its key written as text, its receiver. */
interface ReflectedSet {
  readonly target: Expression;
  readonly key: string | undefined;
  /** The fourth argument, where one is supplied: the receiver a setter runs with as `this`. */
  readonly receiver: Expression | undefined;
}

/** The target, key and any supplied receiver of a native `Reflect.set` of a fixed frame. */
export function reflectedSet(call: CallExpression): ReflectedSet | undefined {
  const given = setArguments(call);
  const [target, key] = given ?? [];
  if (target === undefined || key === undefined) return undefined;
  return { target, key: literalKey(key), receiver: given?.[SLOTS.receiver] };
}

/** Source-written literal accessors do not install the raw argument on an ordinary receiver. */
export function reflectedSetMembers(call: CallExpression): readonly ReflectedMember[] {
  const given = setArguments(call);
  if (given === undefined) return [];
  const target = receiverOf(given);
  const [source, selected, value] = given;
  if (target === undefined || source === undefined || selected === undefined || value === undefined)
    return [];
  if (framedQuietPrimitive(target)) return [];
  const key = literalKey(selected);
  return targetBlocksData(source, key) ? [] : [{ target, lookup: source, key, value }];
}

/** Reflected writes keep the field path and the lookup object for root setter dispatch. */
export function reflectedInstanceFieldWrites(
  call: CallExpression,
  receiverPath: (receiver: Expression) => readonly (string | undefined)[] | undefined,
): readonly ReflectedFieldWrite[] {
  return reflectedSetMembers(call).flatMap(({ target: receiver, lookup, key, value }) => {
    const path = receiverPath(receiver);
    if (path === undefined) return [];
    const receiverLookup = receiverPath(lookup)?.length === 0;
    const target =
      path.length === 0 ? { operation: call, key, ...(!receiverLookup && { lookup }) } : undefined;
    return [{ keys: [...path, key], value, ...(target !== undefined && { target }) }];
  });
}

/** Literal keys stay precise without following calls or mutable key expressions. */
function literalKey(expression: Expression): string | undefined {
  const value = unwrapped(expression);
  if (isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value)) return value.text;
  return isNumericLiteral(value) ? String(Number(value.text)) : undefined;
}

/** Only a selected literal accessor blocks raw data; opaque own fields stop inherited proof. */
function targetBlocksData(target: Expression, key: string | undefined): boolean {
  if (key === undefined) return false;
  let value = unwrapped(target);
  const seen = new Set<Expression>();
  while (isObjectLiteralExpression(value) && !seen.has(value)) {
    seen.add(value);
    const own = ownKind(value, key);
    if (own !== undefined) return own === 'accessor';
    const prototype = value.properties.find((property) => prototypeEntry(property));
    if (prototype === undefined || !isPropertyAssignment(prototype)) return false;
    value = unwrapped(prototype.initializer);
  }
  return false;
}

/** The last possible own field wins; an unread spread or computed key retains possible data. */
export function ownKind(
  value: ObjectLiteralExpression,
  key: string,
): 'accessor' | 'data' | 'opaque' | undefined {
  let kind: 'accessor' | 'data' | 'opaque' | undefined;
  for (const property of value.properties) {
    if (prototypeEntry(property)) continue;
    const name = isSpreadAssignment(property) ? undefined : memberName(property.name);
    if (name === undefined) kind = 'opaque';
    else if (name === key)
      kind =
        isGetAccessorDeclaration(property) || isSetAccessorDeclaration(property)
          ? 'accessor'
          : 'data';
  }
  return kind;
}

/** A literal prototype setter is separate from a computed or shorthand own field. */
function prototypeEntry(property: ObjectLiteralExpression['properties'][number]): boolean {
  return (
    isPropertyAssignment(property) &&
    !isComputedPropertyName(property.name) &&
    memberName(property.name) === '__proto__'
  );
}
