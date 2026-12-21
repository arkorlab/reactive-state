import {
  type Expression,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  type Node,
} from 'typescript/ast';

import { eitherOf } from './closed-immutable.ts';
import { isMember, type Member, memberName } from './closed-kept-carried.ts';
import { FONT_NAMES } from './closed-kept-lists.ts';
import { insideOf } from './uses.ts';

/**
 * What a reading of what a module hands out as it loads (`closed-kept-handed.ts`) keeps as it goes
 * down a value: what it met, and the members read off what it is at. A font's `style` is an object
 * that what it is handed to may give a member, and `style.fontFamily` text, so a value is told apart
 * by what of it is read: `sans.variable` is the font itself of `const sans = { variable: inter }`,
 * and a font's text of `const sans = inter`. It fails closed: of what it cannot say which members are
 * read, it takes the value for whole.
 */

/**
 * Where a reading is: the names of the members read off the value there, from it out, one for whom
 * the code writes none empty, and none where what is read is no font's text (`FONT_NAMES`), as of
 * the value whole (`read`); how many values down it is (`depth`); and each declaration it met, once
 * of each way its members are read (`seen`).
 */
export interface Walk {
  readonly depth: number;
  readonly read: readonly string[];
  readonly seen: Map<Node, ReadonlySet<string>>;
}

/** How many values down a reading goes, through constants, members and literals: past it, a value is held, as a doubt. */
export const DEEPEST = 64;
/** How many members read off a value are told apart: past it, the value is taken for whole. */
const READ = 8;

/** A reading begun anew, of a value whole. */
export function walkAnew(): Walk {
  return { depth: 0, read: [], seen: new Map() };
}

/** The same reading a value further down, of which the members `read` are read. */
export function deeper({ depth, seen }: Walk, read: readonly string[]): Walk {
  const isText = read.length <= READ && FONT_NAMES.has(read.at(-1) ?? '');
  return { depth: depth + 1, read: isText ? read : [], seen };
}

/** Whether the reading meets `declared` for the first time of the members it reads of it, noted. */
export function meets({ read, seen }: Walk, declared: Node): boolean {
  const manner = `${String(read.length)} ${read.at(-1) ?? ''}`;
  const met = seen.get(declared);
  if (met?.has(manner) === true) {
    return false;
  }
  seen.set(declared, new Set(met).add(manner));
  return true;
}

/**
 * Of the members `read` of `value`, written in place, those read of each value it holds: all of
 * either of two, all but the first of an object or a list of literals, and none of any other, as
 * nothing says which of them are.
 */
export function readWithin(value: Expression, read: readonly string[]): readonly string[] {
  if (eitherOf(value) !== undefined) {
    return read;
  }
  const isLiteral = isObjectLiteralExpression(value) || isArrayLiteralExpression(value);
  return isLiteral ? read.slice(1) : [];
}

/** What the members down to `member` are read of first, and their names, from it out: `inter`, `style` and `fontFamily`. */
export function chainOf(member: Member): {
  readonly base: Expression;
  readonly names: readonly string[];
} {
  const names: string[] = [];
  let base: Expression = member;
  while (isMember(base)) {
    names.push(memberName(base) ?? '');
    base = insideOf(base.expression);
  }
  return { base, names: names.toReversed() };
}
