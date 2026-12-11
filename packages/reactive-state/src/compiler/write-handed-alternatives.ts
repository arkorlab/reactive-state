import {
  type ArrayLiteralExpression,
  type BindingName,
  type ClassDeclaration,
  type ClassElement,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isBindingElement,
  isClassDeclaration,
  isClassStaticBlockDeclaration,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  isVoidExpression,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { declaredName } from './cross-declarations.ts';
import { exportedValue } from './cross-exports.ts';
import { followed } from './cross-write-origins.ts';
import type { WriteReading } from './cross-write-types.ts';
import { isPrototypeEntry, nullPrototype } from './exported-prototypes.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { constantInitializer } from './framed-sources.ts';
import { answersOf } from './kept-code.ts';
import { bindingIdentifiers } from './scope.ts';
import { isScript } from './typescript.ts';
import { takenApart } from './write-binding-paths.ts';
import { assignedTo, type Given, importsIn, type Keys } from './write-declarations.ts';
import { changingAccessor, type ReadThrough } from './write-handed-bound.ts';
import { declaredName as memberDeclaredName, isStatic } from './write-handed-classes.ts';
import { outsideOf, type Sight } from './write-handed-importers.ts';
import { loopAssigned } from './write-handed-patterns.ts';
import { memberName } from './write-member-names.ts';
import {
  importedMembersGiven,
  type MemberGiven,
  membersGiven,
  staticMembersGiven,
} from './write-members.ts';
import { heldByValue } from './write-origins.ts';

/**
 * The values a call's callee may be, for `write-handed-callees.ts` to resolve each as a callee of
 * its own (`alternativesOf`): read through a condition's branches, a logical operand, a comma's
 * right side, what a name holds — a constant's value, a variable's or a formal's initializer and
 * what the code assigns it, an import's as its module declares it — and the member a callee reads
 * off what it is called on: of an object or an array the code writes, as the member is written, and
 * as code assigns it later (`membersGiven`): `box.run = …`, `Object.assign`, `defineProperty`.
 */

/** Written values of a primitive: text, a number, a pattern's source, `true`, `false`, `null`. */
export const PRIMITIVES: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.BigIntLiteral,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TemplateExpression,
  SyntaxKind.TrueKeyword,
]);

/** How many values `alternativesOf` reads a callee through before it takes it for any. */
const ALTERNATIVES = 64;

/** A value a callee may be, with the members still to read off it. */
export interface Selected {
  readonly value: Expression;
  readonly keys: Keys;
  /** How many of the members a callee reads off the name it is held by it took already: a static member's one. */
  readonly taken?: number | undefined;
}

/** A formal a callee may be besides what its default and assignments hold, with the members read off it. */
export interface Formal {
  readonly formal: ParameterDeclaration;
  readonly keys: Keys;
}

/** An object the code writes a callee may be a member of, by `key`, read through the names `through`. */
export interface HeldObject {
  readonly object: ObjectLiteralExpression;
  readonly key: string;
  readonly through: readonly ReadThrough[];
}

/**
 * The values a callee may be: those a call may run, each with the members still to read off it;
 * the functions an object the code writes holds as methods, and those objects (`held`); the formals
 * it may be besides what their defaults and assignments hold — what a call hands them; and how many
 * no call runs: a primitive, `void`, the left of `&&`, which `&&` answers only where it is falsy, a
 * member none is.
 */
export interface Alternatives {
  readonly values: Selected[];
  readonly functions: Node[];
  readonly held: HeldObject[];
  readonly formals: Formal[];
  idle: number;
}

/**
 * A value `alternativesOf` reads, with the members still to read off it; `exact` where it was
 * reached through the members the callee reads alone, so that the callee itself stands for it; the
 * names it was read through, the callee's own receiver first — those of what it was read on from,
 * where it names none of its own.
 */
interface Item extends Selected {
  readonly exact: boolean;
  readonly through?: readonly ReadThrough[] | undefined;
  /** How many members are still to read where only the object's own are read: what a spread copies. */
  readonly ownAt?: number | undefined;
}

/** What `alternativesOf` reads a callee for: the callee, the members taken off it, the modules. */
interface Reading {
  readonly callee: Expression;
  readonly keys: Keys;
  readonly reading: WriteReading;
  readonly sight: Sight;
}

/** Whether `name`, an import, names a module of a library's: no module of the application's. */
export function isLibraryImport(name: Identifier, reading: WriteReading): boolean {
  const imported = importsIn(name.getSourceFile()).get(name.text);
  const file = name.getSourceFile().fileName;
  return imported !== undefined && reading.targetOf(imported.specifier, file) === undefined;
}

/**
 * What a module of the application's declares by what `name`, an import, names: the name its
 * declaration binds, or a value it exports.
 */
export function importedValue(name: Identifier, reading: WriteReading): Node | undefined {
  const file = name.getSourceFile().fileName;
  const held = heldByValue(name, []).flatMap((each) =>
    followed(each, file, { reading, seen: new Set() }),
  );
  const [only] = held;
  if (only === undefined || held.length !== 1 || only.path.length > 0 || !isScript(only.holder))
    return undefined;
  const source = reading.parse(only.holder);
  return declaredName(source, only.name) ?? exportedValue(source, only.name);
}

/** What a constant holds — its module's, where `name` is an import of one. */
export function heldConstant(name: Identifier, reading: WriteReading): Expression | undefined {
  const local = constantInitializer(name);
  if (local !== undefined || frameDeclarationOf(name) !== undefined) return local;
  const value = importedValue(name, reading);
  const held = value !== undefined && isIdentifier(value) ? constantInitializer(value) : value;
  return held !== undefined && isExpression(held) ? held : undefined;
}

/**
 * The values `callee`, with `keys` taken off it, may be (`Alternatives`); `undefined` past
 * `ALTERNATIVES`, or where a name or a member may hold what this does not read.
 */
export function alternativesOf(
  callee: Expression,
  keys: Keys,
  sight: Sight,
): Alternatives | undefined {
  const { reading } = sight;
  const found: Alternatives = { values: [], functions: [], held: [], formals: [], idle: 0 };
  const read: Reading = { callee, keys, reading, sight };
  const seen = new Map<Node, Set<string>>();
  const pending: Item[] = [{ value: unwrapped(callee), keys, exact: true }];
  let left = ALTERNATIVES;
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const asked = askedOf(item);
    const paths = seen.get(item.value) ?? new Set<string>();
    if (paths.has(asked)) continue;
    left -= 1;
    if (left < 0) return undefined;
    paths.add(asked);
    seen.set(item.value, paths);
    const next = itemsOf(item, found, read);
    if (next === undefined) return undefined;
    pending.push(...next.map((each) => inherited(each, item)));
  }
  return found;
}

/**
 * `next`, read on from `item`, with what it takes of it where it says none of its own: the names
 * `item` was read through, and where only an object's own members are read, while it is still
 * ahead (`ownAt`).
 */
function inherited(next: Item, item: Item): Item {
  const through = next.through ?? item.through;
  const ahead = item.ownAt !== undefined && next.keys.length >= item.ownAt;
  const ownAt = next.ownAt ?? (ahead ? item.ownAt : undefined);
  return { ...next, through, ownAt };
}

/**
 * What tells `item` apart from another read of its value: the members still to read off it, and
 * the names it was read through, each of which a method it leads to may be replaced through.
 */
function askedOf(item: Item): string {
  const names = (item.through ?? []).map(
    ({ name }) => `${name.getSourceFile().fileName}:${String(name.pos)}`,
  );
  return JSON.stringify([item.keys, names]);
}

/**
 * What `item` is read on as: what it is made of (`branchesOf`), what a member it reads is read off,
 * the member of an object or an array the code writes, what a name holds; each value it is of its
 * own noted in `found`, as `leaf` reads it.
 */
function itemsOf(item: Item, found: Alternatives, read: Reading): readonly Item[] | undefined {
  const { value, keys } = item;
  const branches = branchesOf(value, found);
  if (branches !== undefined) return branches.map((each) => onTo(each, keys));
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = frameMemberName(value);
    if (key !== undefined) {
      return [{ value: unwrapped(value.expression), keys: [key, ...keys], exact: item.exact }];
    }
  } else if (keys.length > 0 && isObjectLiteralExpression(value)) {
    return memberItems(value, item, found);
  } else if (keys.length > 0 && isArrayLiteralExpression(value)) {
    return elementItems(value, keys, found);
  } else if (isIdentifier(value)) {
    return nameItems(item, value, found, read);
  }
  leaf(item, found, read);
  return [];
}

/** `value` read on with `keys` taken off it, no longer the callee itself. */
function onTo(value: Expression, keys: Keys): Item {
  return { value: unwrapped(value), keys, exact: false };
}

/**
 * Notes `item` as a value of its own: idle of a primitive, or of a `null` whatever members are read
 * off it (it has none to run), the callee where it stands for it.
 */
function leaf(item: Item, found: Alternatives, read: Reading): void {
  const { value } = item;
  if (
    (item.keys.length === 0 && (PRIMITIVES.has(value.kind) || globalOf(value) === 'undefined')) ||
    value.kind === SyntaxKind.NullKeyword ||
    isVoidExpression(value)
  )
    found.idle += 1;
  else if (item.exact) found.values.push({ value: read.callee, keys: read.keys });
  else found.values.push({ value, keys: item.keys });
}

/** The values `value` answers of what it is made of: a condition's branches, a logical operand, a comma's right side. */
function branchesOf(value: Expression, found: Alternatives): readonly Expression[] | undefined {
  if (isConditionalExpression(value)) return [value.whenTrue, value.whenFalse];
  if (!isBinaryExpression(value)) return undefined;
  const operator = value.operatorToken.kind;
  if (operator === SyntaxKind.CommaToken) return [value.right];
  if (operator === SyntaxKind.AmpersandAmpersandToken) {
    found.idle += 1;
    return [value.right];
  }
  return operator === SyntaxKind.BarBarToken || operator === SyntaxKind.QuestionQuestionToken
    ? [value.left, value.right]
    : undefined;
}

/**
 * What `name` holds, as `alternativesOf` reads it on (`heldValues`), and, where members are read
 * off it, what code assigns them later (`membersGiven`) — its module's, and the code of each module
 * that imports it (`outsideOf`), unread where one hands it on; itself, a value of its own, where it
 * holds none this reads.
 */
function nameItems(
  item: Item,
  name: Identifier,
  found: Alternatives,
  read: Reading,
): readonly Item[] | undefined {
  const held = heldValues(name, item.keys, found, read.reading);
  if (held === undefined) return undefined;
  if (held.length === 0) leaf(item, found, read);
  // What it holds is read through it: as it is where one member is still to read off it.
  const through = [...(item.through ?? []), { name, whole: item.keys.length === 1 }];
  const values = held.map((each) =>
    onTo(each.value, [...each.keys, ...item.keys.slice(each.taken ?? 0)]),
  );
  if (item.keys.length === 0) return values.map((each) => ({ ...each, through }));
  // Other modules may give it members through their imports, or hand it on (`outsideOf`).
  const outside = outsideOf(name, read.sight);
  if (outside.open) return undefined;
  const declaration = frameDeclarationOf(name);
  const statics =
    declaration !== undefined && isClassDeclaration(declaration)
      ? staticMembersGiven(declaration)
      : [];
  const assigned = [
    ...membersGiven(name),
    ...statics,
    ...importedMembersGiven(name),
    ...outside.given,
  ];
  const given = givenItems(assigned, item.keys);
  return [...values, ...given].map((each) => ({ ...each, through }));
}

/**
 * What code assigns the members `keys` take off a name, or a member they read on from — `assigned`,
 * by the code of its module, of an import too, and of the modules that import it: the assigned
 * value, with the members past it still to read; none of a member within one they take.
 */
function givenItems(assigned: readonly MemberGiven[], keys: Keys): readonly Item[] {
  return assigned.flatMap((given) => {
    const { path } = given;
    if (path.length > keys.length) return [];
    const matches = path.every((key, index) => {
      const wanted = keys[index];
      return key === undefined || wanted === undefined || key === wanted;
    });
    return matches ? [onTo(given.value, [...given.keys, ...keys.slice(path.length)])] : [];
  });
}

/**
 * What `at`, a name, holds as `alternativesOf` reads it on, each with the members to take off it
 * first: a variable's initializer — a constant's — or a formal's default, and each value the code
 * assigns it, noting the formal; what a pattern takes (`patternHeld`); what an import's module
 * declares by it. None where it is a value of its own: a global, a function, a class, a formal no
 * code gives a value. `undefined` where the code may give it a value this does not read: a loop's
 * head, a pattern's, or to a function's or a class's name.
 */
function heldValues(
  at: Identifier,
  keys: Keys,
  found: Alternatives,
  reading: WriteReading,
): readonly Selected[] | undefined {
  if (globalOf(at) !== undefined) return [];
  const declaration = frameDeclarationOf(at);
  if (declaration === undefined) return importHeld(at, reading).map((value) => whole(value));
  if (loopAssigned(declaration)) return undefined;
  const assigned = assignedTo(declaration, at);
  if (!isVariableDeclaration(declaration) && !isParameterDeclaration(declaration))
    return assigned.length > 0 ? declaredHeld(declaration, keys, assigned, found) : [];
  if (!isIdentifier(declaration.name)) return patternHeld(declaration, at, assigned);
  if (assigned.some((each) => each.keys.length > 0)) return undefined;
  const initial = declaration.initializer === undefined ? [] : [declaration.initializer];
  const values = [...initial, ...assigned.map((each) => each.value)];
  if (isParameterDeclaration(declaration) && values.length > 0)
    found.formals.push({ formal: declaration, keys });
  return values.map((value) => whole(value));
}

/**
 * What the name of a function the code declares and assigns again holds: the function itself — or,
 * past `keys`, a member of it, the language's but where code gives it one (`givenItems`) — and each
 * value the code assigns it; `undefined` of a class's name, or of one a pattern assigns.
 */
function declaredHeld(
  declaration: Node,
  keys: Keys,
  assigned: readonly Given[],
  found: Alternatives,
): readonly Selected[] | undefined {
  if (assigned.some((each) => each.keys.length > 0)) return undefined;
  const values = assigned.map((each) => whole(each.value));
  if (isClassDeclaration(declaration)) {
    const member = staticHeld(declaration, keys, found);
    return member === undefined ? undefined : [...member, ...values];
  }
  if (!isFunctionDeclaration(declaration)) return undefined;
  if (keys.length > 0) found.idle += 1;
  else if (!found.functions.includes(declaration)) found.functions.push(declaration);
  return values;
}

/**
 * The static member the first of `keys` reads off `made`, a class the code declares: a method,
 * noted as a function; what a field holds as written, which takes that key. `undefined` of the
 * class itself, of a member by a key this cannot read, an accessor, or one a class it extends may
 * supply.
 */
function staticHeld(
  made: ClassDeclaration,
  keys: Keys,
  found: Alternatives,
): readonly Selected[] | undefined {
  const [key] = keys;
  if (key === undefined) return undefined;
  const member = staticMemberOf(made, key);
  if (member === null) return undefined;
  if (member !== undefined) return staticValue(member, keys, found);
  // None by that name: what a class it extends supplies, or none, which no call runs.
  const extended = made.heritageClauses?.some((each) => each.token === SyntaxKind.ExtendsKeyword);
  if (extended === true) return undefined;
  found.idle += 1;
  return [];
}

/** The last static member `made` declares by `key`; `null` where one has a key this cannot read. */
function staticMemberOf(made: ClassDeclaration, key: string): ClassElement | null | undefined {
  let member: ClassElement | undefined;
  for (const each of made.members) {
    if (!isStatic(each) || isClassStaticBlockDeclaration(each)) continue;
    const name = memberDeclaredName(each);
    if (name === null) return null;
    if (name === key) member = each;
  }
  return member;
}

/**
 * What `member`, a static member a callee reads, holds as one of its values: a method, noted as a
 * function — past further keys, a member of a function; what a field holds as written; `undefined`
 * of an accessor.
 */
function staticValue(
  member: ClassElement,
  keys: Keys,
  found: Alternatives,
): readonly Selected[] | undefined {
  if (isMethodDeclaration(member)) {
    if (keys.length > 1) found.idle += 1;
    else if (!found.functions.includes(member)) found.functions.push(member);
    return [];
  }
  if (!isPropertyDeclaration(member)) return undefined;
  if (member.initializer !== undefined) return [{ value: member.initializer, keys: [], taken: 1 }];
  found.idle += 1;
  return [];
}

/** `value`, as it is, no member taken off it first. */
function whole(value: Expression): Selected {
  return { value, keys: [] };
}

/** What the module of the application's `name`, an import, names declares by it, as `alternativesOf` reads it on. */
function importHeld(name: Identifier, reading: WriteReading): readonly Expression[] {
  const declared = isLibraryImport(name, reading) ? undefined : importedValue(name, reading);
  return declared !== undefined && isExpression(declared) ? [declared] : [];
}

/**
 * What `name`, which the pattern of `declaration` binds, holds: none where the code assigns it
 * nothing, the callee itself then read as the member the pattern takes; where the code does, that
 * member of a variable's initializer, by the keys the pattern takes it by, and each value the code
 * assigns it. `undefined` where it may hold a value this does not read: past a default along the
 * pattern, a formal's own default or a rest, by a key the compile cannot read, a loop's or a
 * `catch`'s, a formal's the code assigns, or one an assignment's pattern assigns.
 */
function patternHeld(
  declaration: VariableDeclaration | ParameterDeclaration,
  name: Identifier,
  assigned: readonly Given[],
): readonly Selected[] | undefined {
  const taken = takenApart(declaration.name, name.text);
  const defaulted = isParameterDeclaration(declaration) && declaration.initializer !== undefined;
  if (defaulted || taken.defaults.length > 0) return undefined;
  if (assigned.length === 0) return [];
  const { initializer } = declaration;
  if (initializer === undefined || isParameterDeclaration(declaration)) return undefined;
  const readable = !taken.keys.includes(undefined) && !throughRest(declaration.name, name);
  if (!readable || assigned.some((each) => each.keys.length > 0)) return undefined;
  return [{ value: initializer, keys: taken.keys }, ...assigned.map((each) => whole(each.value))];
}

/** Whether `pattern` takes `name` past a rest, which holds a copy of what is left. */
function throughRest(pattern: BindingName, name: Identifier): boolean {
  const bound = bindingIdentifiers(pattern).find((each) => each.text === name.text);
  if (bound === undefined) return true;
  for (let at: Node = bound.parent; at !== pattern.parent; at = at.parent)
    if (isBindingElement(at) && at.dotDotDotToken !== undefined) return true;
  return false;
}

/**
 * The member `keys` take first off `object`, an object the code writes (`supplying`), read
 * `through` the names that hold it, which notes it as one code may replace that member on: a
 * method is noted as a function, but past further keys, which read the language's members of a
 * function; none, which no call runs, where nothing may supply it. `undefined` of a key this cannot
 * read, or of an accessor, whose answer it does not read.
 */
function memberItems(
  object: ObjectLiteralExpression,
  item: Item,
  found: Alternatives,
): readonly Item[] | undefined {
  const { keys, through = [] } = item;
  const [key, ...rest] = keys;
  if (key === undefined) return undefined;
  const supply = supplying(object, key);
  if (supply === undefined) return undefined;
  // Code a name that holds it is handed to may replace the member, or its prototype.
  if (through.length > 0) found.held.push({ object, key, through });
  const { members, spreads } = supply;
  // What a spread copies is its own members alone.
  const prototype = item.ownAt === keys.length ? undefined : supply.prototype;
  if (prototype === undefined && members.length === 0 && spreads.length === 0) {
    if (
      item.ownAt !== keys.length &&
      Object.hasOwn(Object.prototype, key) &&
      !nullPrototype(object)
    )
      return undefined;
    // None of the application's: a call of it throws, or runs the language's.
    found.idle += 1;
    return [];
  }
  return [
    ...members.flatMap((each) => memberValue(each, rest, found)),
    ...spreads.map((each) => ({ ...onTo(each, keys), ownAt: keys.length })),
    ...(prototype === undefined ? [] : [onTo(prototype, keys)]),
  ];
}

/** What may supply the member `key` of an object the code writes. */
interface Supplying {
  /** The last member it writes by that name, and each by a key it computes past it, which may be it. */
  readonly members: readonly ObjectLiteralElementLike[];
  /** What each spread past that member spreads. */
  readonly spreads: readonly Expression[];
  /** What its `__proto__` is written as, where it writes no member by that name. */
  readonly prototype: Expression | undefined;
}

/**
 * What may supply the member `key` of `object` (`Supplying`): of a spread of an object written
 * there, its own member by that name as written (`copiedMember`); a getter and a setter of it
 * together. `undefined` where the object has an accessor that may change what it holds
 * (`changingAccessor`), which a read or a write of a member runs, and which may replace it.
 */
function supplying(object: ObjectLiteralExpression, key: string): Supplying | undefined {
  if (object.properties.some((each) => changingAccessor(each))) return undefined;
  const supply: Supply = { members: [], spreads: [], prototype: undefined, own: false };
  for (const property of object.properties) supplied(property, key, supply);
  const { members, spreads, own, prototype } = supply;
  return { members, spreads, prototype: own ? undefined : prototype };
}

/** What `supplying` has read of an object so far, and whether it writes a member by the key itself. */
interface Supply {
  members: ObjectLiteralElementLike[];
  spreads: Expression[];
  prototype: Expression | undefined;
  own: boolean;
}

/** Notes in `supply` what `property`, a member of an object the code writes, supplies of `key`. */
function supplied(property: ObjectLiteralElementLike, key: string, supply: Supply): void {
  if (isSpreadAssignment(property)) {
    const copied = copiedMember(property.expression, key);
    if (copied === undefined) supply.spreads.push(property.expression);
    else if (copied !== null) owned(copied, supply);
    return;
  }
  const name = memberName(property.name);
  if (isPrototypeEntry(property)) supply.prototype = property.initializer;
  else if (name === key) owned(property, supply);
  else if (name === undefined) supply.members.push(property);
}

/** Notes `member` in `supply` as the member by the key itself: past what came ahead, but its accessor's pair. */
function owned(member: ObjectLiteralElementLike, supply: Supply): void {
  supply.own = true;
  supply.members = accessorPair(supply.members, member) ? [...supply.members, member] : [member];
  supply.spreads = [];
}

/**
 * The member by `key` a spread of `value` copies, where `value` is an object written there of
 * members by names alone: that member, or `null` where it has none by that name; `undefined` of
 * anything else, which may hold any.
 */
function copiedMember(value: Expression, key: string): ObjectLiteralElementLike | null | undefined {
  const literal = framedQuietSource(value, false);
  if (literal === undefined || !isObjectLiteralExpression(literal)) return undefined;
  const named = literal.properties.every((each) => {
    const accessor = isGetAccessorDeclaration(each) || isSetAccessorDeclaration(each);
    if (accessor || isSpreadAssignment(each)) return false;
    const name = memberName(each.name);
    return name !== undefined && name !== '__proto__';
  });
  if (!named) return undefined;
  const member = literal.properties.findLast(
    (each) => !isSpreadAssignment(each) && memberName(each.name) === key,
  );
  return member ?? null;
}

/** Whether `member`, an accessor, pairs with `members`, the accessor of the other kind by its name. */
function accessorPair(members: readonly ObjectLiteralElementLike[], member: Node): boolean {
  const [other] = members;
  if (other === undefined || members.length !== 1) return false;
  const getter = isGetAccessorDeclaration(other) && isSetAccessorDeclaration(member);
  return getter || (isSetAccessorDeclaration(other) && isGetAccessorDeclaration(member));
}

/** What a member of an object holds, with `rest` still to read off it: a method is noted in `found`. */
function memberValue(
  property: ObjectLiteralElementLike,
  rest: Keys,
  found: Alternatives,
): readonly Item[] {
  if (isPropertyAssignment(property)) return [onTo(property.initializer, rest)];
  if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
    return [onTo(property.name, rest)];
  if (isMethodDeclaration(property)) {
    // A method read again through another name is the same function.
    if (rest.length > 0) found.idle += 1;
    else if (!found.functions.includes(property)) found.functions.push(property);
  }
  // A getter's read answers what it answers — a function it writes there, that function; a
  // setter's alone, `undefined`.
  if (!isGetAccessorDeclaration(property)) return [];
  return answersOf(property).flatMap((answer) => {
    const value = unwrapped(answer);
    const written = isFunctionExpression(value) || isArrowFunction(value);
    if (!written || rest.length > 0) return [onTo(answer, rest)];
    if (!found.functions.includes(value)) found.functions.push(value);
    return [];
  });
}

/**
 * The element `keys` take first off `array`, an array the code writes: that element; none, which
 * no call runs, of a key that is no element's — a method of the language's arrays, `length` — or
 * of one it lacks; `undefined` of a key this cannot read, or past a spread ahead of it.
 */
function elementItems(
  array: ArrayLiteralExpression,
  keys: Keys,
  found: Alternatives,
): readonly Item[] | undefined {
  const [key, ...rest] = keys;
  if (key === undefined) return undefined;
  const index = Number(key);
  if (!Number.isSafeInteger(index) || index < 0) {
    found.idle += 1;
    return [];
  }
  if (array.elements.slice(0, index + 1).some((each) => isSpreadElement(each))) return undefined;
  const element = array.elements[index];
  if (element === undefined || element.kind === SyntaxKind.OmittedExpression) {
    found.idle += 1;
    return [];
  }
  return [onTo(element, rest)];
}
