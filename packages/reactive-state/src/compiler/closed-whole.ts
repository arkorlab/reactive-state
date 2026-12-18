import {
  type BindingElement,
  type CallExpression,
  type ExportAssignment,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isExportAssignment,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isJsxSpreadAttribute,
  isNewExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isRegularExpressionLiteral,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type ObjectLiteralExpression,
  type PropertyAssignment,
  type RegularExpressionLiteral,
  type SourceFile,
  SyntaxKind,
  type TaggedTemplateExpression,
  type VariableDeclaration,
} from 'typescript/ast';

import { globalOf } from './bounded.ts';
import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import {
  eitherOf,
  isFreezing,
  isLiteral,
  isPlainFunction,
  isPrimitive,
  type Literal,
  saysThis,
} from './closed-immutable.ts';
import { declarationsOf } from './closed-imported.ts';
import { globalCallee, isMember, memberName } from './closed-kept-carried.ts';
import { BARE_CLASSES, FORMATS } from './closed-kept-lists.ts';
import { declarationOf, topDeclarationOf } from './closed-kept-names.ts';
import { type Made, madeBy } from './closed-made.ts';
import {
  holdsPlace,
  isKeysPattern,
  keysOf,
  placeNamed,
  valuesGiven,
} from './closed-part-places.ts';
import { type HolderReading, importOf } from './closed-writes-holders.ts';
import { isBuiltInPlace, isColumnsRecord } from './drizzle-built.ts';
import { rootOf } from './kept-code.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * Which constants of a module the code writes whole (`shownOf`), as the closed rule of what a module
 * keeps between calls reads them (`closed-kept-declared.ts`): everything such a constant holds is
 * written where it is declared, or is judged where its own name is, so the code that uses it shows
 * all that may change it (`closed-parts.ts`). It is made of
 *
 * - a primitive, a pattern, a function written in place that says no `this`, an element of React's
 *   of such values, which React freezes, and a format of `Intl`'s, of whatever it is made, which
 *   nothing the language has changes: what it reads of the host is another rule's
 *   (`closed-untracked.ts`);
 * - what the language makes that holds nothing of the application's: what its functions and methods
 *   answer of text and numbers (`closed-made.ts`), `Number(…)`, `Object.keys(LABELS)`; and, of
 *   whatever it is made, a date, a URL, a pattern or an encoder (`BARE_CLASSES`);
 * - an object, a list, a `Map` or a `Set` written of such values, one handed to `Object.freeze`
 *   among them: none of an accessor, of a prototype given, nor of a method that says `this`, which
 *   may write the object it is called of;
 * - either of two such, `process.env.DARK ? DARK : LIGHT`;
 * - a name, or a member of one, whose value is told where it is declared (`Telling`, which the parts
 *   answer, `closed-parts.ts`), but a function's that says `this`, or a class's method's, which may
 *   write the object that is made of it (`isCaller`); of a name nothing declares, a global of the
 *   language's own or one the platforms hold alike (`isGlobalAlike`);
 * - and what a library's maker makes of such values (`closed-makers.ts`), which holds no data of
 *   the application's: a font of `next/font`, a component of `next/dynamic` or of React's `memo`
 *   (`MAKERS`);
 * - what a builder of Drizzle's made, as a name of it is: an object or a list written of what a
 *   builder made there alone, `{ createdAt: integer('created_at') }`, `[asc(todos.title)]`
 *   (`holdsBuiltAlone`); and a pattern of keys alone of what a record of columns answers,
 *   `const { secret, ...rest } = getTableColumns(todos)`, each name a column, the rest an object of
 *   columns (`isColumnsRecord`). Their writes are read where the code makes them
 *   (`closed-parts.ts`).
 *
 * Of anything else a constant is given — what another call answers, an instance of a class, the
 * global object, the environment whole, the rest a pattern takes — its declaration shows nothing: it
 * is state.
 */

/** What the code shows a value it writes whole to be: what the language's make (`Made`), or any other. */
export type Shown = Made | 'whole';

/** What the reader of a constant tells of what its value reads. */
export interface Telling {
  /** Whether the module that holds what `value` reads writes into it as it loads. */
  readonly isFilled: (value: Expression) => boolean;
  /** Whether a call of `callee` answers none of the application's data (`closed-makers.ts`). */
  readonly isMaker: (callee: Expression) => boolean;
  /**
   * What `name`, read within it, is shown to be, or a member of it: `members` are the names down to
   * that, the last read first (`membersRead`). Nothing, where its declaration tells none.
   */
  readonly shown: (name: Identifier, members: readonly (string | undefined)[]) => Shown | undefined;
}

/** Which functions were found to say `this`, read once. */
const CALLERS = new WeakMap<Node, boolean>();

/**
 * A value the code writes, or the language makes there, that code may change in place; or what a
 * builder of Drizzle's made there, which a method of its own changes, a call or a tag.
 */
export type Changeable =
  | CallExpression
  | Literal
  | NewExpression
  | RegularExpressionLiteral
  | TaggedTemplateExpression;

/** The classes of the language's whose instances hold what they are made of, and change in place. */
const CONTAINERS: ReadonlySet<string> = new Set(['Map', 'Set']);

/** The class of the language's, or of the platform's, that `value` makes an instance of. */
export function constructed(value: Node): string | undefined {
  return isNewExpression(value) ? globalOf(insideOf(value.expression)) : undefined;
}

/** Whether `value` is a `Map` or a `Set` the code makes. */
export function isContainer(value: Node): value is NewExpression {
  return CONTAINERS.has(constructed(value) ?? '');
}

/** The flags `pattern` writes: `g` of `/x/g`, and of `new RegExp('x', 'g')`; none it does not show. */
export function flagsOf(pattern: Node): string | undefined {
  if (isRegularExpressionLiteral(pattern)) {
    const { text } = pattern;
    return text.slice(text.lastIndexOf('/') + 1);
  }
  const isMade = isNewExpression(pattern) && constructed(pattern) === 'RegExp';
  const [source, given] = isMade ? (pattern.arguments ?? []) : [];
  const flags = given === undefined ? undefined : insideOf(given);
  if (flags !== undefined) {
    return isStringLiteral(flags) ? flags.text : undefined;
  }
  // Of no flags given, a pattern has those of the one it is made of, and of text none.
  return source !== undefined && isPrimitive(source) ? '' : undefined;
}

/**
 * Whether `value` is one the code writes, or makes there, that code may change in place: of a
 * pattern, one that moves where it starts at next, of the flag `g` or `y`, or of flags not shown;
 * and what a builder of Drizzle's made there (`isBuiltInPlace`), which a literal written whole of
 * such alone holds (`holdsBuiltAlone`), and a method of its own changes, `notNull`, `append`.
 */
export function isChangeable(value: Expression): value is Changeable {
  if (isRegularExpressionLiteral(value) || constructed(value) === 'RegExp') {
    return /[gy]/u.test(flagsOf(value) ?? 'g');
  }
  const isBuilt =
    (isCallExpression(value) || isTaggedTemplateExpression(value)) && isBuiltInPlace(value);
  return (
    isBuilt ||
    isLiteral(value) ||
    isContainer(value) ||
    BARE_CLASSES.get(constructed(value) ?? '') === true
  );
}

/** Whether `member`, of an object the code writes, gives its prototype, whose members it has too. */
export function givesPrototype({ name }: PropertyAssignment): boolean {
  return (isIdentifier(name) || isStringLiteral(name)) && name.text === '__proto__';
}

/** What the members of `object` are given; none where one is an accessor, or says `this`. */
export function memberValues(object: ObjectLiteralExpression): readonly Expression[] | undefined {
  const values: Expression[] = [];
  for (const member of object.properties) {
    if (isPropertyAssignment(member) && !givesPrototype(member)) {
      values.push(member.initializer);
    } else if (isSpreadAssignment(member)) {
      values.push(member.expression);
    } else if (isShorthandPropertyAssignment(member) && isIdentifier(member.name)) {
      values.push(member.name);
    } else if (!isPlainFunction(member)) {
      return undefined;
    }
  }
  return values;
}

/** What `element`, an element the code writes, is given: by its attributes, and as its children. */
function givenTo(element: Node): readonly Expression[] {
  const given: Expression[] = [];
  const visit = (node: Node): void => {
    if (!isJsxExpression(node) && !isJsxSpreadAttribute(node)) {
      node.forEachChild(visit);
    } else if (node.expression !== undefined) {
      given.push(node.expression);
    }
  };
  visit(element);
  return given;
}

/** What `value` is made of, where it is made of values in turn; none of what the rule does not know. */
function madeOf(value: Expression): readonly Expression[] | undefined {
  if (isArrayLiteralExpression(value)) {
    return value.elements.map((each) => (isSpreadElement(each) ? each.expression : each));
  }
  if (isObjectLiteralExpression(value)) {
    return memberValues(value);
  }
  if (isContainer(value)) {
    return value.arguments ?? [];
  }
  if (isCallExpression(value)) {
    return isFreezing(value) || isAssigning(value) ? value.arguments : undefined;
  }
  if (isJsxElement(value) || isJsxSelfClosingElement(value) || isJsxFragment(value)) {
    return givenTo(value);
  }
  return eitherOf(value);
}

/** What `receiver`, which a method is called on, is shown to be of what the language's methods alone are of. */
function receiverOf(receiver: Expression, telling: Telling): Made | undefined {
  const shown = shownOf(receiver, telling);
  // What its own module puts in it as it loads may have methods of its own.
  return shown === 'whole' || (shown === 'data' && telling.isFilled(receiver)) ? undefined : shown;
}

/** What a value is shown to be that may be any of those shown to be `given`: nothing, where one is none. */
export function oneOf(given: readonly (Shown | undefined)[]): Shown | undefined {
  if (given.includes(undefined)) {
    return undefined;
  }
  if (given.includes('whole')) {
    return 'whole';
  }
  return given.every((each) => each === 'primitive') ? 'primitive' : 'data';
}

/**
 * Whether `value`, an object or a list the code writes, holds what a builder of Drizzle's made
 * written there alone (`isBuiltInPlace`), each of its values at a place of its own:
 * `{ createdAt: integer('created_at') }`, `[asc(todos.title)]`. None of one that holds anything
 * beside, a `Map`, text, a method, nor of a spread, which copies what the value spread holds,
 * `{ ...getTableColumns(todos) }`.
 */
function holdsBuiltAlone(value: Expression, made: readonly Expression[]): boolean {
  const isWhole = isArrayLiteralExpression(value)
    ? value.elements.every((each) => !isSpreadElement(each))
    : isObjectLiteralExpression(value) &&
      value.properties.every((each) => isPropertyAssignment(each));
  return isWhole && made.length > 0 && made.every((each) => isBuiltInPlace(each));
}

/**
 * What `value`, made of values in turn, is shown to be: what they are, of either of two and of one
 * frozen; and data, of a literal or a container of data alone, and of no function. A literal of
 * what a builder made alone (`holdsBuiltAlone`) is shown as a name of what a builder made is: no
 * state, whose own writes are read where the code makes them (`closed-parts.ts`).
 */
function writtenAs(value: Expression, telling: Telling): Shown | undefined {
  const made = madeOf(value);
  if (made !== undefined && holdsBuiltAlone(value, made)) {
    return 'whole';
  }
  const given = made?.map((each) => shownOf(each, telling));
  const shown = given && oneOf(given);
  if (shown === undefined || isFreezing(value) || eitherOf(value) !== undefined) {
    return shown;
  }
  const holdsMethod = isObjectLiteralExpression(value) && value.properties.length !== given?.length;
  const isHolder = isLiteral(value) || isContainer(value);
  return isHolder && !holdsMethod && shown !== 'whole' ? 'data' : 'whole';
}

/**
 * Whether `node` is a call of the language's `Object.assign`, which answers the value it is given
 * first, given the members of each other: `Object.assign(CardRoot, { Title: CardTitle })`.
 */
export function isAssigning(node: Expression): node is CallExpression {
  return (
    isCallExpression(node) &&
    node.arguments.length > 0 &&
    globalCallee(node.expression) === 'Object.assign'
  );
}

/** What `Object.assign` copies into `object`, where it is the object the call writes first. */
export function copiedInto(object: ObjectLiteralExpression): readonly Expression[] {
  const { parent } = useOf(object);
  const call = isCallExpression(parent) && isAssigning(parent) ? parent : undefined;
  const [target, ...copied] = call?.arguments ?? [];
  return target !== undefined && insideOf(target) === object ? copied : [];
}

/**
 * Whether `object` is given a member `name` of its own by what `Object.assign` copies into it: an
 * object written there of a member of the name, or of one the code does not name; any other value,
 * which may hold one of any name.
 */
export function copiesPlace(object: ObjectLiteralExpression, name: string): boolean {
  return copiedInto(object).some((each) => {
    const source = insideOf(each);
    return !isObjectLiteralExpression(source) || holdsPlace(source, name);
  });
}

/** Whether `value` makes a format of `Intl`'s, `new Intl.NumberFormat('ja-JP')`. */
function isFormat(value: Expression): boolean {
  const made = isNewExpression(value) || isCallExpression(value) ? value.expression : undefined;
  const [space, name = ''] = (made && globalCallee(made))?.split('.', 2) ?? [];
  return space === 'Intl' && FORMATS.has(name);
}

/** The names of the members `value` reads of its root, the last read first: `undefined` of a key the code computes. */
export function membersRead(value: Expression): readonly (string | undefined)[] {
  const read: (string | undefined)[] = [];
  for (let at = value; isMember(at); at = insideOf(at.expression)) {
    read.push(memberName(at));
  }
  return read;
}

/** The name `value` reads, past the members it reads of it. */
function rootRead(value: Expression): Identifier | undefined {
  let at = value;
  while (isMember(at)) {
    at = insideOf(at.expression);
  }
  return isIdentifier(at) ? at : undefined;
}

/** What `value` is shown to be where a maker answers it, of values each shown to be something: whole. */
function answeredAs(value: Expression, telling: Telling): Shown | undefined {
  const isMade =
    isCallExpression(value) &&
    telling.isMaker(value.expression) &&
    value.arguments.every((each) => shownOf(each, telling) !== undefined);
  return isMade ? 'whole' : undefined;
}

/**
 * What `node`, a constant's initializer, is shown to be (see above): nothing, of a value the code
 * does not write whole.
 */
export function shownOf(node: Expression, telling: Telling): Shown | undefined {
  const value = insideOf(node);
  if (isPrimitive(value)) {
    return 'primitive';
  }
  const changes = BARE_CLASSES.get(constructed(value) ?? '');
  if (changes === true) {
    return 'data';
  }
  if (
    changes === false ||
    isPlainFunction(value) ||
    isRegularExpressionLiteral(value) ||
    isFormat(value)
  ) {
    return 'whole';
  }
  // A name, and a member of one, as the reader tells it, the members read as they are.
  const root = rootRead(value);
  if (root !== undefined) {
    return telling.shown(root, membersRead(value));
  }
  if (isMember(value)) {
    const on = shownOf(value.expression, telling);
    return on === 'list' ? 'primitive' : on;
  }
  const made = isCallExpression(value)
    ? madeBy(value, (receiver) => receiverOf(receiver, telling))
    : undefined;
  return made ?? answeredAs(value, telling) ?? writtenAs(value, telling);
}

/**
 * How many constants down, each made of the one before, a declaration's value is read
 * (`shownByDeclaration`): `C2` of `const C1 = [C0]; const C2 = [C1];` is two down.
 */
const DEEPEST = 128;

/** How many declarations down each reading (`told`) stands, as one is read. */
const DEPTHS = new WeakMap<Map<Node, Shown | undefined>, number>();

/**
 * What `declaration`, a constant's or what a module exports by default, shows its value to be, of
 * what `telling` tells its value reads (`Parts.tells`); of a pattern, each member it takes of it.
 * Each read once (`told`), and nothing of one while it is read, nor of one more than `DEEPEST`
 * constants down from the one asked: no stack follows a chain of any length, and nothing shown keeps
 * the constant, and each made of it.
 */
export function shownByDeclaration(
  declaration: ExportAssignment | VariableDeclaration,
  telling: Telling,
  told: Map<Node, Shown | undefined>,
): Shown | undefined {
  if (told.has(declaration)) {
    return told.get(declaration);
  }
  const depth = DEPTHS.get(told) ?? 0;
  if (depth >= DEEPEST) {
    return undefined;
  }
  told.set(declaration, undefined);
  DEPTHS.set(told, depth + 1);
  try {
    const values = valuesGiven(declaration);
    // Of a pattern of keys alone, what a record of columns gives each name is a column, and its rest
    // an object of columns (`isColumnsRecord`); a pattern within it may take a column's own.
    const isPattern = isVariableDeclaration(declaration) && isKeysPattern(declaration.name);
    const given = keysOf(declaration).flatMap((keys) => {
      const taken: Telling = {
        ...telling,
        shown: (name, members) => telling.shown(name, [...keys, ...members]),
      };
      return (
        values?.map((each) =>
          isPattern && isColumnsRecord(each) ? 'whole' : shownOf(each, taken),
        ) ?? [undefined]
      );
    });
    told.set(declaration, values && oneOf(given));
  } finally {
    DEPTHS.set(told, depth);
  }
  return told.get(declaration);
}

/** What `declared`, a name or the statement that exports a value by none, gives its value by. */
export function valueOf(declared: Node): Node {
  if (!isIdentifier(declared)) {
    return isExportAssignment(declared) ? insideOf(declared.expression) : declared;
  }
  const { parent } = declared;
  const value = isVariableDeclaration(parent) ? parent.initializer : undefined;
  return value === undefined ? parent : insideOf(value);
}

/**
 * Whether what `declared` declares (`declarationsOf`) is a function that says `this`; or, where a
 * member of it is read (`ofMember`), a class, whose methods may.
 */
export function isCaller(declared: Node, ofMember: boolean): boolean {
  const value = valueOf(declared);
  if (isClassDeclaration(value) || isClassExpression(value)) {
    return ofMember;
  }
  if (!isFunctionDeclaration(value) && !isFunctionExpression(value)) {
    return false;
  }
  let says = CALLERS.get(value);
  if (says === undefined) {
    says = saysThis(value);
    CALLERS.set(value, says);
  }
  return says;
}

/**
 * The name `receiver` reads, through each variable's other name of a name as it is declared: `api` of
 * `a` of `const a = api`, and of `let a = api`, which may be given another later, as what the code
 * shows of it.
 */
export function aliasedOf(receiver: Expression): Expression {
  const seen = new Set<Node>();
  let at = insideOf(receiver);
  for (let declared = isIdentifier(at) ? declarationOf(at)?.declared : undefined; ;) {
    const variable = declared?.parent;
    const given =
      variable !== undefined && isVariableDeclaration(variable) ? variable.initializer : undefined;
    const next = given === undefined ? undefined : insideOf(given);
    if (declared === undefined || next === undefined || seen.has(declared) || !isIdentifier(next)) {
      return at;
    }
    seen.add(declared);
    at = next;
    declared = declarationOf(next)?.declared;
  }
}

/** What `name` declares, of the module's top level by `declarationsOf`, else where it stands; none of a global. */
export function declaredOf(name: Identifier, reading: HolderReading): readonly Node[] {
  const declared = declarationOf(name)?.declared;
  if (declared === undefined) {
    return [];
  }
  return topDeclarationOf(name) === undefined ? [declared] : (declarationsOf(name, reading) ?? []);
}

/** What `object`, of the application's code, gives its member `name`: its value, or itself of a method. */
function memberGiven(object: Node, name: string): readonly Node[] {
  const members = isObjectLiteralExpression(object) ? object.properties : [];
  return members.flatMap((each): readonly Node[] => {
    if (isSpreadAssignment(each) || placeNamed(each.name) !== name) {
      return [];
    }
    if (isPropertyAssignment(each)) {
      return [insideOf(each.initializer)];
    }
    return isShorthandPropertyAssignment(each) && isIdentifier(each.name) ? [each.name] : [each];
  });
}

/**
 * What `value` reads, of the application's code: what a name declares, and of a member of an object
 * of literals that holds one, what the object gives it there (`memberGiven`), read from the name out,
 * however many members down; of a module's whole, its export of the member read first.
 */
export function valuesRead(value: Expression, reading: HolderReading): readonly Node[] {
  const names: string[] = [];
  let inner = insideOf(value);
  while (isPropertyAccessExpression(inner)) {
    names.push(inner.name.text);
    inner = insideOf(inner.expression);
  }
  if (!isIdentifier(inner)) {
    return [];
  }
  // Of a module's whole, the member read first is the export of that name, none of another's.
  const declared = topDeclarationOf(inner);
  const read = names.toReversed();
  const [first] = read;
  const isNamespace =
    declared !== undefined && first !== undefined && importOf(declared)?.name === '*';
  const declarations = isNamespace
    ? declarationsOf(inner, reading, first)
    : declarationsOf(inner, reading);
  let values: readonly Node[] = (declarations ?? []).map((each) => valueOf(each));
  const members = isNamespace ? read.slice(1) : read;
  for (const name of members) {
    values = values.flatMap((object) => memberGiven(object, name));
  }
  return values;
}

/** Of each file, the declarations of the names its code gives a prototype (`isPrototyped`). */
const PROTOTYPED = new WeakMap<SourceFile, ReadonlySet<Node>>();

/** The language's functions that give what they are handed first a prototype. */
const PROTOTYPING: ReadonlySet<string> = new Set([
  'Object.setPrototypeOf',
  'Reflect.setPrototypeOf',
]);

/** The name `node` gives a prototype: `ROWS` of `ROWS.__proto__ = API` and of `Object.setPrototypeOf(ROWS, API)`. */
function prototypedAt(node: Node): Identifier | undefined {
  if (isBinaryExpression(node)) {
    const { left, operatorToken } = node;
    const isProto =
      operatorToken.kind === SyntaxKind.EqualsToken &&
      isMember(left) &&
      memberName(left) === '__proto__';
    return isProto && isMember(left) ? rootOf(left.expression) : undefined;
  }
  if (!isCallExpression(node) || !PROTOTYPING.has(globalCallee(node.expression) ?? '')) {
    return undefined;
  }
  const [first] = node.arguments;
  return first === undefined ? undefined : rootOf(first);
}

/**
 * Whether the code of the file of `declared` gives what it declares a prototype, whose methods are
 * then any: `ROWS.__proto__ = API`, `Object.setPrototypeOf(ROWS, API)`. Read once of a file.
 */
function isPrototyped(declared: Node): boolean {
  const sourceFile = declared.getSourceFile();
  let found = PROTOTYPED.get(sourceFile);
  if (found === undefined) {
    const given = new Set<Node>();
    const pending: Node[] = [sourceFile];
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      const name = prototypedAt(at);
      const named = name === undefined ? undefined : declarationOf(name)?.declared;
      if (named !== undefined) {
        given.add(named);
      }
      at.forEachChild((child) => {
        pending.push(child);
      });
    }
    found = given;
    PROTOTYPED.set(sourceFile, found);
  }
  return found.has(declared);
}

/** What the variable whose pattern takes `element` is given: `S` of `const { api } = S`. */
function patternSourceOf(element: BindingElement): Expression | undefined {
  let at: Node = element;
  while (isBindingElement(at) || isObjectBindingPattern(at) || isArrayBindingPattern(at)) {
    at = at.parent;
  }
  return isVariableDeclaration(at) ? at.initializer : undefined;
}

/**
 * Whether `receiver`, as what its name declares shows it — through a constant's other name, an
 * import, a member of an object of literals — may hold a method of any name of its own: a function,
 * which a module may give members; a class, of static methods; an instance of a class or a function
 * of the application's; any member read off one of those, which code may give anything,
 * `S.label` of a class `S`, or taken of one by a pattern, `const { label } = S`; and a value its
 * file's code gives a prototype (`isPrototyped`). Each value once (`seen`).
 */
export function declaresMethods(
  receiver: Expression,
  reading: HolderReading,
  seen = new Set<Node>(),
): boolean {
  const name = insideOf(receiver);
  if (isMember(name) && declaresMethods(name.expression, reading, seen)) {
    return true;
  }
  const declared = isIdentifier(name) ? declaredOf(name, reading) : [];
  if (declared.some((each) => isPrototyped(each))) {
    return true;
  }
  const values = isIdentifier(name)
    ? declared.map((each) => valueOf(each))
    : valuesRead(name, reading);
  return values.some((value) => {
    if (seen.has(value)) {
      return false;
    }
    seen.add(value);
    if (isFunctionLike(value) || isClassDeclaration(value) || isClassExpression(value)) {
      return true;
    }
    if (isNewExpression(value)) {
      const made = rootOf(value.expression);
      return made !== undefined && declaredOf(made, reading).length > 0;
    }
    // A name a pattern takes, of what the pattern takes it of.
    const taken = isBindingElement(value) ? patternSourceOf(value) : undefined;
    if (taken !== undefined) {
      return declaresMethods(taken, reading, seen);
    }
    return isExpression(value) && declaresMethods(value, reading, seen);
  });
}

/** Whether `name`, which nothing declares, is of a global no code of the application's changes. */
export function isGlobalAlike(name: Identifier): boolean {
  const { text } = name;
  return BUILT_INS.has(text) || PLATFORM_ALIKE.has(text);
}
