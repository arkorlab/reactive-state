import {
  type BindingElement,
  type BindingName,
  type ExportAssignment,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isCallExpression,
  isElementAccessExpression,
  isExportAssignment,
  isIdentifier,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  type ObjectBindingPattern,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type SourceFile,
  type SpreadAssignment,
  type VariableDeclaration,
} from 'typescript/ast';

import { bindingIdentifiers, variableOf } from './binding-identifiers.ts';
import { isEnvironment } from './closed-immutable.ts';
import { type Member, memberName } from './closed-kept-carried.ts';
import type { KeptReading } from './closed-kept.ts';
import type { Changeable } from './closed-whole.ts';
import type { Holder, HolderReading } from './closed-writes-holders.ts';
import { constantOf } from './declared-names.ts';
import { isBuiltInPlace, isColumnsRecord } from './drizzle-built.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * A part of a constant that a value holds, and where it holds it (`Held`), as the closed rule of
 * what a module keeps between calls follows one (`closed-parts.ts`). A value is the part itself,
 * `PLANS[0]`, or is made anew and holds it at a place, `{ plans: PLANS }` at `plans`, and at one
 * within another, `[{ plans: PLANS }]` at `plans` of each index. So what is read of a value is what
 * it holds at that place, a step nearer; and what a value is put in holds it a step further.
 */

/**
 * A part of a constant that code may change: an object, a list, a container or a pattern the code
 * writes, or a list of text, a date or a URL the language makes there; a module, by its source; a
 * document, by its file; a module of whatever name (`ANY_MODULE`); and what a segment exports for
 * Next.js of a value the code does not write whole, by its name.
 */
export type Part = Changeable | Identifier | SourceFile | string;

/** What the code loads by a name it computes, `import(name)`: a module, or a document, of any name. */
export const ANY_MODULE = '*';

/** A part of a constant that a value holds, and where. */
export interface Held {
  readonly part: Part;
  /**
   * The places down to it, the value's own first, each the name of a member, an index, or one of
   * `ANY`. Of none, the value is the part itself, and a write into it changes the constant; of any,
   * the value is made anew, and a write into it changes itself alone.
   */
  readonly at: readonly string[];
}

/** The places that are not told apart: each index of a list, and each name or index. */
export const ANY = { index: '#', member: '*' } as const;

/** Whether `place` is an index of a list. */
export function isIndex(place: string): boolean {
  return place === ANY.index || /^\d+$/u.test(place);
}

/** Whether what is read at the place `read` may be what is held at `place`. */
export function reaches(place: string, read: string): boolean {
  return (
    place === read ||
    place === ANY.member ||
    read === ANY.member ||
    (place === ANY.index && isIndex(read)) ||
    (read === ANY.index && isIndex(place))
  );
}

/** What a value holds that holds `held` at `place`. */
export function placed(place: string, held: readonly Held[]): readonly Held[] {
  return held.map(({ at, part }) => ({ at: [place, ...at], part }));
}

/** Whether the value that holds `held` is the part itself, not one made anew. */
export function isItself(held: Held): boolean {
  return held.at.length === 0;
}

/** Whether `held` is a list a constant's literal writes. */
export function isWrittenList(held: Held): boolean {
  const { part } = held;
  return typeof part !== 'string' && isItself(held) && isArrayLiteralExpression(part);
}

/** The place `name`, a member's or a pattern's, is of; any, of a name the code computes. */
export function placeNamed(name: Node | undefined): string {
  return name !== undefined &&
    (isIdentifier(name) || isStringLiteral(name) || isNumericLiteral(name))
    ? name.text
    : ANY.member;
}

/** Whether `object`, an object the code writes, holds a member `name`, or one the code does not name. */
export function holdsPlace(object: ObjectLiteralExpression, name: string): boolean {
  return object.properties.some((each) => {
    const place = isSpreadAssignment(each) ? ANY.member : placeNamed(each.name);
    return place === name || place === ANY.member;
  });
}

/** What a literal holds at a place: of none, what a spread gives it, at any of its own. */
export interface Placed {
  readonly place?: string;
  readonly value: Expression;
}

/** What `value`, a literal, holds at each place (`Placed`): of a list, at each index; of an object, by name. */
export function placesOf(value: Expression): readonly Placed[] {
  if (isArrayLiteralExpression(value)) {
    return value.elements.map((each) =>
      isSpreadElement(each) ? { value: each.expression } : { place: ANY.index, value: each },
    );
  }
  return isObjectLiteralExpression(value)
    ? value.properties.flatMap((each): readonly Placed[] => {
        if (isSpreadAssignment(each)) {
          return [{ value: each.expression }];
        }
        if (isPropertyAssignment(each)) {
          return [{ place: placeNamed(each.name), value: each.initializer }];
        }
        return isShorthandPropertyAssignment(each) && isIdentifier(each.name)
          ? [{ place: each.name.text, value: each.name }]
          : [];
      })
    : [];
}

/**
 * What of `held`, that a copy of an object holds, is at none of the places of `names`: what a
 * pattern's rest takes beside them, `{ tags, ...rest }`. What is held at any place may be at another.
 */
export function besides(
  held: readonly Held[],
  names: readonly (Node | undefined)[],
): readonly Held[] {
  const places = new Set(names.map((name) => placeNamed(name)));
  return held.filter(({ at }) => {
    const [place = ANY.member] = at;
    return place === ANY.member || place === ANY.index || !places.has(place);
  });
}

/**
 * What of `held`, that `spread` copies into an object written, the object holds: a member written
 * after it takes the place of the one it copies, `{ ...DEFAULTS, tags: [] }`.
 */
export function spreadInto(spread: SpreadAssignment, held: readonly Held[]): readonly Held[] {
  const { parent: object } = spread;
  const members: readonly ObjectLiteralElementLike[] = isObjectLiteralExpression(object)
    ? object.properties
    : [];
  const after = members.slice(members.indexOf(spread) + 1);
  return besides(
    held,
    after.map((each) => (isSpreadAssignment(each) ? undefined : each.name)),
  );
}

/** The place `member` reads. */
export function placeRead(member: Member): string {
  const index = isElementAccessExpression(member) ? insideOf(member.argumentExpression) : member;
  return memberName(member) ?? (isNumericLiteral(index) ? index.text : ANY.member);
}

/**
 * The constant `part` is of: the module that holds it, its name there, and what declares it — of a
 * pattern that takes a literal apart where it stands, the first name it binds; of a name, itself.
 */
export function constantOfPart(part: Part): Holder & { readonly declared?: Identifier } {
  if (typeof part === 'string') {
    return { holder: part, name: part === ANY_MODULE ? '*' : 'default' };
  }
  const holder = part.getSourceFile().fileName;
  if (isIdentifier(part)) {
    return { declared: part, holder, name: part.text };
  }
  let at: Node = part;
  while (!isVariableDeclaration(at) && !isSourceFile(at)) {
    at = at.parent;
  }
  const [declared] = isVariableDeclaration(at) ? bindingIdentifiers(at.name) : [];
  if (declared !== undefined) {
    return { declared, holder, name: declared.text };
  }
  // A module's whole; or what one exports by default.
  return { holder, name: isSourceFile(part) ? '*' : 'default' };
}

/** The elements of the pattern `name`, and of each within it; none of a name alone. */
function elementsOf(name: BindingName | undefined): readonly BindingElement[] {
  return name === undefined || isIdentifier(name)
    ? []
    : name.elements.flatMap((each) =>
        isBindingElement(each) ? [each, ...elementsOf(each.name)] : [],
      );
}

/**
 * Whether `name`, a constant's, is a pattern of keys alone: of an object, each element a name, by
 * its key or by another, and a rest a name, `{ secret, id: key, ...rest }`; none of a pattern within
 * it, `{ id: { config } }`, nor of a list's.
 */
export function isKeysPattern(name: Node | undefined): name is ObjectBindingPattern {
  return (
    name !== undefined &&
    isObjectBindingPattern(name) &&
    name.elements.every((each) => each.name !== undefined && isIdentifier(each.name))
  );
}

/**
 * Whether `element` is the rest a pattern of keys alone of a constant (`isKeysPattern`) takes of
 * what a record of columns answers, `rest` of `const { secret, ...rest } = getTableColumns(todos)`
 * (`isColumnsRecord`): an object of its own, of columns, which holds what it is by its name
 * (`Parts`).
 */
export function isRestOfColumns(
  element: BindingElement,
): element is BindingElement & { readonly name: Identifier } {
  const { dotDotDotToken: rest, name, parent: pattern } = element;
  const isNamed = rest !== undefined && name !== undefined && isIdentifier(name);
  const variable = isNamed ? variableOf(name) : undefined;
  return (
    variable?.initializer !== undefined &&
    variable.name === pattern &&
    isKeysPattern(pattern) &&
    isColumnsRecord(variable.initializer)
  );
}

/**
 * Whether `part` is what a builder of Drizzle's made written in a literal, or as a pattern's
 * default (`isBuiltInPlace`): a member of it, `QUERIES.listing.queryChunks`, `X.createdAt.config`,
 * is of what its own methods change, so it holds itself at any place (`Parts`). Not a constant's
 * whole value, `getTableColumns(todos)` taken apart, each name a column (`isRestOfColumns`).
 */
export function isWrittenBuilt(part: Part): boolean {
  const isBuilt =
    typeof part !== 'string' &&
    (isCallExpression(part) || isTaggedTemplateExpression(part)) &&
    isBuiltInPlace(part);
  return isBuilt && !isVariableDeclaration(useOf(part).parent);
}

/**
 * What a constant of a module's top level is given, with the defaults of the pattern that takes it
 * apart — these alone, of the variables `const { SITE_URL = '/' } = process.env` takes, text or none
 * — or what the module exports by default: none of any other declaration; of a pattern that takes a
 * rest, which is an object, or a list, of its own, but of a record of columns (`isRestOfColumns`);
 * nor of `export =`, whose importers name no export.
 */
export function valuesGiven(
  declaration: ExportAssignment | VariableDeclaration,
): readonly Expression[] | undefined {
  if (isExportAssignment(declaration)) {
    return declaration.isExportEquals ? undefined : [declaration.expression];
  }
  const { initializer, name, parent: list } = declaration;
  const { parent: statement } = list;
  const isTop = isVariableStatement(statement) && isSourceFile(statement.parent);
  const elements = elementsOf(name);
  const takesRest = elements.some(
    (each) => each.dotDotDotToken !== undefined && !isRestOfColumns(each),
  );
  if (initializer === undefined || !isTop || takesRest || !constantOf(declaration)) {
    return undefined;
  }
  const defaults = elements.flatMap((each) => each.initializer ?? []);
  return elements.length > 0 && isEnvironment(initializer) ? defaults : [initializer, ...defaults];
}

/** What `declaration` takes of its value: it whole, of a name; of a pattern, each member, by its name. */
export function keysOf(
  declaration: ExportAssignment | VariableDeclaration,
): readonly (readonly string[])[] {
  const name = isVariableDeclaration(declaration) ? declaration.name : undefined;
  if (name === undefined || isIdentifier(name)) {
    return [[]];
  }
  if (isArrayBindingPattern(name)) {
    return [...name.elements.keys()].map((at) => [String(at)]);
  }
  return name.elements.map((each) => [placeNamed(each.propertyName ?? each.name)]);
}

/**
 * The keys a pattern takes `declared` by, the last first, as `#takes` reads members: `b`, `a` of
 * `const { a: { b } } = X`, an index of a list's pattern; none of a name declared alone.
 */
export function pathOf(declared: Node): readonly string[] {
  const path: string[] = [];
  for (let at = declared.parent; isBindingElement(at); at = at.parent.parent) {
    const pattern = at.parent;
    path.push(
      isArrayBindingPattern(pattern)
        ? String(pattern.elements.indexOf(at))
        : placeNamed(at.propertyName ?? at.name),
    );
  }
  return path;
}

/**
 * `held`, each part once at a place: along a chain of constants, each made of the last and again of
 * its members, `{ ...last, db: { ...last.db } }`, the ways to one part multiply.
 */
export function once(held: readonly Held[]): readonly Held[] {
  const found = new Map<Part, Set<string>>();
  return held.filter(({ at, part }) => {
    const places = found.get(part) ?? new Set();
    found.set(part, places);
    const place = JSON.stringify(at);
    const isNew = !places.has(place);
    places.add(place);
    return isNew;
  });
}

export { variableOf } from './binding-identifiers.ts';

/**
 * What the parts are read with (`closed-parts.ts`), beside the code: what the rule is told of
 * Drizzle and of the exports the compile has read among it.
 */
export interface PartsReading extends HolderReading, KeptReading {
  /** The parts that `declared`, a function of a segment's, answers Next.js (`isAnswering`). */
  readonly answered: (declared: Identifier) => readonly Part[];
  /** Whether the part's own module writes into it as it loads. */
  readonly isFilled: (part: Part) => boolean;
}
