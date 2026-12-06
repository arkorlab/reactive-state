import {
  type ElementAccessExpression,
  type Expression,
  type GetAccessorDeclaration,
  isComputedPropertyName,
  isElementAccessExpression,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type PropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { constantKey, frameMemberName } from './framed-bindings.ts';
import { constantOrigin } from './framed-sources.ts';
import { answersOf } from './kept-code.ts';
import type { Keys } from './write-declarations.ts';
import { isWild } from './write-handed-keys.ts';
import { memberName } from './write-member-names.ts';

/**
 * The functions of an object the code writes that run with it as `this` (`ownSelves`), and where a
 * read of a getter of it holds what the walk reads, which lies at another member of it
 * (`getterPath`) — for `write-handed-climb.ts`.
 */

/**
 * Where what `member` — a read off an object the code writes, by a getter it declares — answers
 * holds what the walk reads, which lies at `path` of the object: of an answer read off `this` —
 * `this.item` of `{ item: target, get selected() { return this.item; } }` — past the keys it
 * reads; of one this cannot read, at none, as the value itself; the nearest of several. `undefined`
 * where no getter of the object by that name is in sight, or none of its answers holds it.
 */
export function getterPath(
  member: PropertyAccessExpression | ElementAccessExpression,
  path: Keys,
): Keys | undefined {
  const object = writtenObject(member.expression);
  const key = frameMemberName(member);
  if (object === undefined || key === undefined) return undefined;
  const getter = effectiveGetter(object, key);
  if (getter === undefined) return undefined;
  let held: Keys | undefined;
  for (const answer of answersOf(getter)) {
    const read = thisKeys(answer);
    const mapped = read === undefined ? [] : past(read, path);
    if (mapped !== undefined && (held === undefined || mapped.length < held.length)) held = mapped;
  }
  return held;
}

/** An own data definition replaces a getter. A setter beside it keeps that getter. */
function effectiveGetter(
  object: ObjectLiteralExpression,
  key: string,
): GetAccessorDeclaration | undefined {
  for (const field of object.properties.toReversed()) {
    if (isSpreadAssignment(field)) {
      if (!leavesKey(field.expression, key)) return undefined;
      continue;
    }
    const name = ownKey(field);
    if (name === undefined) return undefined;
    if (name !== key || isSetAccessorDeclaration(field) || isPrototypeEntry(field)) continue;
    return isGetAccessorDeclaration(field) ? field : undefined;
  }
  return undefined;
}

/** A directly written spread with only unrelated own keys leaves this getter in place. */
function leavesKey(source: Expression, key: string): boolean {
  const spread = unwrapped(source);
  return (
    isObjectLiteralExpression(spread) &&
    spread.properties.every((field) => {
      const name = ownKey(field);
      return name !== undefined && (name !== key || isPrototypeEntry(field));
    })
  );
}

/** The member written by a property, with computed constants read as in the access itself. */
function ownKey(field: ObjectLiteralElementLike): string | undefined {
  if (isSpreadAssignment(field)) return undefined;
  const { name } = field;
  return isComputedPropertyName(name) ? constantKey(name.expression) : memberName(name);
}

/**
 * The object the code writes `value` is: as written, or a `const`'s that holds it so — through
 * `const` aliases of it in turn (`constantOrigin`).
 */
function writtenObject(value: Expression): ObjectLiteralExpression | undefined {
  const at = constantOrigin(value);
  return at !== undefined && isObjectLiteralExpression(at) ? at : undefined;
}

/** The keys `answer` reads off `this` in turn — `item`, `inner` of `this.item.inner`; `undefined` of another answer. */
function thisKeys(answer: Expression): Keys | undefined {
  const keys: (string | undefined)[] = [];
  let at = unwrapped(answer);
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    keys.unshift(frameMemberName(at));
    at = unwrapped(at.expression);
  }
  return at.kind === SyntaxKind.ThisKeyword ? keys : undefined;
}

/**
 * Where what lies at `path` of an object lies in what `read`, the keys read off it in turn,
 * answers: past them; at none, as the value itself, of a part of it; `undefined` where they part.
 */
function past(read: Keys, path: Keys): Keys | undefined {
  for (const [index, key] of read.entries()) {
    if (index >= path.length) return [];
    const held = path[index];
    if (key !== undefined && key !== held && !isWild(held)) return undefined;
  }
  return path.slice(read.length);
}

/** The functions of an object the code writes whose `this` is the object: methods, accessors, members written as a `function`. */
export function ownSelves(object: ObjectLiteralExpression): readonly Node[] {
  return object.properties.flatMap((member): readonly Node[] => {
    const accessor = isGetAccessorDeclaration(member) || isSetAccessorDeclaration(member);
    if (accessor || isMethodDeclaration(member)) return [member];
    if (!isPropertyAssignment(member)) return [];
    const value = unwrapped(member.initializer);
    return isFunctionExpression(value) ? [value] : [];
  });
}
