import {
  type ElementAccessExpression,
  type Expression,
  isArrayLiteralExpression,
  isElementAccessExpression,
  isOmittedExpression,
  isSpreadElement,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { AssignedFrameSource } from './framed-assignment-patterns.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedMembers } from './framed-forwarded-selections.ts';
import { framedKeyNames } from './framed-keys.ts';
import { prototypeSlotsWritten, prototypeWrittenNames } from './native-prototype-writes.ts';

/**
 * What an element read selects, as the native holders a write or a read reaches follow it
 * (`globalSources`, of `native-global-writes.ts`): of a key the compile reads, or each of the names
 * it may be, the member of that name; of a key it cannot read, the value read off — a native holder
 * holds what it holds — and each member it lists, `[Object.prototype, box][index]`. For a write's
 * own target or receiver (`inheritedWrites`), a number's key a value does not hold of its own
 * selects what arrays inherit where any module may write one there (`prototypeSlotsWritten`), and a
 * name read on past an unread key selects what a module writes on a prototype of that name
 * (`prototypeWrittenNames`): none, then, for every native holder may be one.
 */

/** A value a member access is read off, where the read is, and the keys it reads on by. */
interface ElementReading {
  readonly value: Expression;
  readonly point: Node;
  readonly keys: readonly string[];
}

/** What a bigint index's key spells: digits a sign may lead; a number's spells as `Number` does. */
const DIGITS = /^-?\d+$/u;

/**
 * What the member read `access`, read on by `reading`'s keys, may select: of a name, the member of
 * that name; for `inheritedWrites`, none where what arrays inherit or a name past an unread key may
 * hold any value.
 */
export function nativeMemberSources(
  access: PropertyAccessExpression | ElementAccessExpression,
  reading: ElementReading,
  inheritedWrites = false,
): readonly ElementReading[] | undefined {
  const { point, keys } = reading;
  const container = access.expression;
  if (!isElementAccessExpression(access))
    return [{ value: container, point, keys: [access.name.text, ...keys] }];
  const key = frameMemberName(access);
  const names = key === undefined ? framedKeyNames(access.argumentExpression) : [key];
  if (names !== undefined) {
    if (inheritedWrites && names.some((name) => inheritedSlot(access, name))) return undefined;
    return names.map((name) => ({ value: container, point, keys: [name, ...keys] }));
  }
  if (inheritedWrites && mayInheritUnknownElement(access.getSourceFile(), keys)) return undefined;
  const members = framedSelectedMembers(container, [], point);
  return [
    { value: container, point, keys: [] },
    ...members.map((each) => readOn(each, point, keys)),
  ];
}

/** Whether an unread element key in `source`, read on by `keys`, may select an inherited holder. */
function mayInheritUnknownElement(source: SourceFile, keys: readonly string[]): boolean {
  if (prototypeSlotsWritten(source)) return true;
  if (keys.length === 0) return false;
  const written = prototypeWrittenNames(source);
  return written === undefined || keys.some((name) => written.has(name));
}

/** A listed member read at `point`, read on by its own keys and then `keys`. */
function readOn(member: AssignedFrameSource, point: Node, keys: readonly string[]): ElementReading {
  return { value: member.value, point, keys: [...member.keys, ...keys] };
}

/**
 * Whether the element read `access` by `name` may select what arrays inherit there: a number's name
 * where a module may write one on a prototype, but of an element an array written there holds.
 */
function inheritedSlot(access: ElementAccessExpression, name: string): boolean {
  if (String(Number(name)) !== name && !DIGITS.test(name)) return false;
  return prototypeSlotsWritten(access.getSourceFile()) && !ownElement(access.expression, name);
}

/** Whether an array written there holds an element of its own at the index `name`. */
function ownElement(container: Expression, name: string): boolean {
  const array = unwrapped(container);
  const index = Number(name);
  if (!isArrayLiteralExpression(array) || !Number.isSafeInteger(index) || String(index) !== name)
    return false;
  const held = array.elements.slice(0, index + 1);
  const element = held[index];
  return (
    element !== undefined &&
    !isOmittedExpression(element) &&
    held.every((each) => !isSpreadElement(each))
  );
}
