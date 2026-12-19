import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isCatchClause,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMetaProperty,
  isNewExpression,
  isObjectLiteralExpression,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isTypeOfExpression,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import { globalCallee, isMember, type Member, memberName } from './closed-kept-carried.ts';
import { closedKept } from './closed-kept-declared.ts';
import { declarationOf } from './closed-kept-names.ts';
import { type KeptReading, writtenAtNode } from './closed-kept.ts';
import { importWrittenAt, ownWrittenAt } from './closed-settled-imports.ts';
import { madeOf } from './closed-settled-made.ts';
import { runsAgain, writesPlainly } from './closed-settled-writes.ts';
import { globalNamed } from './closed-untracked-names.ts';
import {
  CLOSED_UNTRACKED,
  globalUse,
  LOCAL_DATE,
  LOCALE,
  textOf,
  type Use,
  useAs,
} from './closed-untracked.ts';
import { firstIn } from './first-runs.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * What makes a `shared` module answer otherwise each time, or on each side, it runs, and whether an
 * import of one is written where it stands, by a closed rule of the code's own syntax: what a compile
 * answers by (`Readings.shared`, `answering-readings.ts`). Of a module it says the first, in document
 * order, of
 *
 * - a read the rule of what nothing tracks finds (`closed-untracked.ts`) — the clock, chance, the
 *   locale, local time, a global of one host's — or of `process.env`, or `import.meta`; and a test of
 *   whether the global object holds a name, but one every side holds, `'Map' in globalThis`; a
 *   member of the global object read as the global it names, `globalThis.Math.random()`; and a
 *   date's format given no date, of a format the module plainly made (`madeOf`);
 * - `Proxy` made or read, but tested;
 * - a function of the language's that asks whether a value is frozen, sealed or extensible
 *   (`FLAGS`), by its name, of whatever it is handed: the authority's inputs are frozen copies;
 * - the words of an error a `catch` binds: its `message`, its `stack`, its text; and a function or a
 *   class the module declares, by its name, written as text or read of its `name`;
 * - what the module writes in place, each time a function of it is called, of what its top level
 *   holds — `count += 1`, `cache.set(key, value)` — as the rule of what a module keeps finds it
 *   (`writtenAt`, `closed-kept-declared.ts`), and plainly so (`closed-settled-writes.ts`); or, of a
 *   value it made of the platform's classes, by their methods that write it, `QUERY.append(key,
 *   value)`, of a pattern of the flag `g` or `y`, by `test` and `exec`, and of an object, a class or
 *   an instance it made, by a method of its own that writes its `this`, `ids.next()` of `const ids =
 *   new Ids()` (`ownWrittenAt`, `closed-settled-imports.ts`, of what `closed-settled-made.ts` reads
 *   it made).
 *
 * A finding may refuse an application that worked, so the rule names what the code plainly does, and
 * a doubt is none: a date of one value the code does not write as text, `new Date(at)`; a `File` of
 * options the code does not write there, or that give its `lastModified`; a format's method given
 * no date, of a format the module may not have made, `money.format()`; a global every side holds,
 * held or handed on; what the module holds, handed on, `check.test(RULES, value)`; and a write into
 * what may be another value, by `let list = EMPTY` given a list of its own.
 */

/** No name. */
const NONE: ReadonlySet<string> = new Set();

/** What a `shared` module holds of Drizzle's: nothing, as it imports no library. */
const NO_DRIZZLE: KeptReading = {
  built: () => false,
  clientsOf: () => NONE,
  handlesOf: () => NONE,
};

/** The methods of a date's format that write the present where they are given no date. */
const PRESENT: ReadonlySet<string> = new Set(['format', 'formatToParts']);

/**
 * Whether the code at each node writes in place what a module holds, as `writtenAtNode` reads it,
 * read once.
 */
const WRITES = new WeakMap<Node, boolean>();

/** The members of `Date`, `Math` and `URL` that answer of the clock or of chance. */
const CHANCE: ReadonlySet<string> = new Set(['createObjectURL', 'now', 'random']);

/** What is said of the platform's classes that read the clock as they make one. */
const TIMED: ReadonlyMap<string, string> = new Map([
  ['Event', "reads an event's `timeStamp`, of the time it was made"],
  ['File', 'makes a `File` of no `lastModified`, which it takes of the time'],
]);

/** The language's globals a host holds or not: a page holds `SharedArrayBuffer` isolated alone. */
const HOSTS: ReadonlySet<string> = new Set(['SharedArrayBuffer']);

/** The language's functions that ask whether a value holds a key. */
const HAS: ReadonlySet<string> = new Set(['Object.hasOwn', 'Reflect.has']);

/**
 * The language's functions that ask whether a value is frozen, sealed or extensible, which the
 * authority's frozen copy of an input answers otherwise than the page's value.
 */
const FLAGS: ReadonlySet<string> = new Set([
  'Object.isExtensible',
  'Object.isFrozen',
  'Object.isSealed',
  'Reflect.isExtensible',
]);

/** The members of an error that answer its words, or the frames it was made in. */
const WORDS: ReadonlySet<string> = new Set(['message', 'stack', 'toString']);

/** The members of a function that answer its name, or its source. */
const BUNDLED: ReadonlySet<string> = new Set(['name', 'toString']);

/** The operators that make text of what stands beside them, where either is text. */
const ADDING: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.PlusEqualsToken, SyntaxKind.PlusToken]);

/** What `made`, a call or a construction of `Date`, reads of the clock or of the time zone. */
function dateMade(made: CallExpression | NewExpression): string | undefined {
  const [first, second] = made.arguments ?? [];
  if (!isNewExpression(made)) {
    return 'calls `Date()`, of the time';
  }
  if (first === undefined) {
    return 'makes `new Date()`, of the time';
  }
  if (second !== undefined || isSpreadElement(first)) {
    return 'makes `new Date(year, month, …)`, of the time zone where it runs';
  }
  return textOf(first) === undefined
    ? undefined
    : 'makes a one-argument `Date` whose text may use the time zone where it runs';
}

/** The call of `member`, a member read, where the code calls it there. */
function callOf(member: Expression): CallExpression | undefined {
  const { at, parent } = useOf(member);
  return isCallExpression(parent) && parent.expression === at ? parent : undefined;
}

/** What `read`, of the member `name` of `global`, `Date`, `Math` or `URL`, reads. */
function memberOf(global: string, name: string, read: Expression): string | undefined {
  if (CHANCE.has(name)) {
    return `calls \`${global}.${name}()\`, of chance or of the time`;
  }
  const [given] = (name === 'parse' ? callOf(read)?.arguments : undefined) ?? [];
  return given === undefined || textOf(given) === undefined
    ? undefined
    : 'parses text that may use the time zone where it runs';
}

/** Whether `options`, written there, give no member `key`: of no spread, no key the code computes. */
function givesNo(options: Expression, key: string): boolean {
  const value = insideOf(options);
  return (
    isObjectLiteralExpression(value) &&
    value.properties.every((each) => {
      const name = isSpreadAssignment(each) ? undefined : each.name;
      const isWritten = name !== undefined && (isIdentifier(name) || isStringLiteral(name));
      return isWritten && name.text !== key;
    })
  );
}

/**
 * Whether `made`, a `File`, plainly takes the time: made of no options, or of options written there
 * that give no `lastModified`.
 */
function isUndated(made: CallExpression | NewExpression): boolean {
  const given = made.arguments ?? [];
  if (given.some((each) => isSpreadElement(each))) {
    return false;
  }
  const options = given[2];
  return options === undefined || givesNo(options, 'lastModified');
}

/** What `use`, of the global `name`, reads, where the rule of what nothing tracks finds it. */
function inputOf(name: string, use: Use): string | undefined {
  if (name === 'Date' && use.as === 'made') {
    return dateMade(use.by);
  }
  if (name === 'File') {
    return use.as === 'made' && isUndated(use.by) ? TIMED.get(name) : undefined;
  }
  if (name === 'Date' || name === 'Math' || name === 'URL') {
    return use.as === 'member' ? memberOf(name, use.name ?? '', use.read) : undefined;
  }
  return (
    TIMED.get(name) ?? `reads \`${name}\`, a global of chance, of the time or of where it runs`
  );
}

/**
 * Whether the global object, read at `read`, is asked whether it holds a name, and which, where the
 * code writes it (none of a key it computes): `'Map' in globalThis`, `Object.hasOwn(globalThis, 'Map')`,
 * `Reflect.has(globalThis, 'Map')`.
 */
function askedOf(read: Identifier): { readonly name: string | undefined } | undefined {
  const { at, parent } = useOf(read);
  if (isBinaryExpression(parent)) {
    const isIn = parent.operatorToken.kind === SyntaxKind.InKeyword && parent.right === at;
    return isIn ? { name: textOf(parent.left) } : undefined;
  }
  if (!isCallExpression(parent) || !HAS.has(globalCallee(parent.expression) ?? '')) {
    return undefined;
  }
  const [, key] = parent.arguments;
  const isHeld = isExpression(at) && parent.arguments.indexOf(at) === 0;
  return isHeld && key !== undefined ? { name: textOf(key) } : undefined;
}

/** What a test of whether the global object holds `name` says: none of a name every side holds. */
function heldTest(name: string | undefined): string | undefined {
  if (name === undefined) {
    return 'tests whether the global object holds a name it computes, which tells where it runs';
  }
  return !HOSTS.has(name) && (BUILT_INS.has(name) || PLATFORM_ALIKE.has(name))
    ? undefined
    : `tests whether the global object holds \`${name}\`, which tells where it runs`;
}

/**
 * What `read`, a member of the global `name`, reads where it is a function of the language's that
 * asks whether a value is frozen, sealed or extensible (`FLAGS`): the authority's inputs are frozen
 * copies, the page's are not.
 */
function flagsRead(name: string, read: Expression): string | undefined {
  const global = `${name}.${memberName(read) ?? ''}`;
  if (!FLAGS.has(global)) {
    return undefined;
  }
  return callOf(read) === undefined
    ? `reads \`${global}\`, whose answer of an input differs between the browser's mutable value and the authority's frozen copy`
    : `calls \`${global}()\` on what may be an input, whose flags differ between the browser's mutable value and the authority's frozen copy`;
}

/**
 * What the code reads of the global `name`, used as `use` at `at` — its name, or a member of the
 * global object that names it — where the rule of what nothing tracks finds that use (`found`): none
 * of a global every side holds, held.
 */
function namedRead(name: string, use: Use, at: Expression, found: boolean): string | undefined {
  const isTested = use.as === 'tested';
  if (name === 'Proxy' && !isTested) {
    return "makes or reads a `Proxy`, whose traps run the application's code each time either side reads it";
  }
  const flags = use.as === 'member' ? flagsRead(name, use.read) : undefined;
  if (flags !== undefined) {
    return flags;
  }
  const isHeld = isTested || use.as === 'whole';
  // The global object is there on every side.
  const isAlike =
    BUILT_INS.has(name) || PLATFORM_ALIKE.has(name) || (isTested && name === 'globalThis');
  if (!(found || name === 'process') || (isAlike && isHeld)) {
    return undefined;
  }
  return isTypeOfExpression(useOf(at).parent)
    ? `tests whether \`${name}\` is there, which tells where it runs`
    : inputOf(name, use);
}

/**
 * What `read`, a name, reads of a global that answers otherwise: of a global by the rule of what
 * nothing tracks's lexical reading (`globalNamed`) — none of a name a declaration around it gives, a
 * name a type alone or another scope gives is the global's.
 */
function globalRead(read: Identifier): string | undefined {
  const global = globalNamed(read);
  if (global === undefined) {
    return undefined;
  }
  const asked = global === 'globalThis' ? askedOf(read) : undefined;
  if (asked !== undefined) {
    return heldTest(asked.name);
  }
  const use = useAs(read);
  if (global !== 'globalThis' || use.as !== 'member' || use.name === undefined) {
    return namedRead(global, use, read, CLOSED_UNTRACKED.untrackedAt(read) !== undefined);
  }
  // `globalThis.document` is `document`, read as its name is, where the member stands.
  const used = useAs(use.read);
  return namedRead(use.name, used, use.read, globalUse(use.name, used) !== undefined);
}

/** Whether `node` is an error a `catch` binds, by its name. */
function isCaught(node: Expression): boolean {
  const name = insideOf(node);
  const found = isIdentifier(name) ? declarationOf(name) : undefined;
  return found !== undefined && isCatchClause(found.scope);
}

/** Whether `node` names a function or a class the module declares, or gives a variable. */
function namesFunction(node: Expression): boolean {
  const name = insideOf(node);
  const declaring = isIdentifier(name) ? declarationOf(name)?.declared.parent : undefined;
  if (declaring === undefined) {
    return false;
  }
  const given = isVariableDeclaration(declaring) ? declaring.initializer : undefined;
  const value = given === undefined ? declaring : insideOf(given);
  return (
    isFunctionDeclaration(value) ||
    isClassDeclaration(value) ||
    isArrowFunction(value) ||
    isFunctionExpression(value) ||
    isClassExpression(value)
  );
}

/**
 * Whether `node` is plainly a date's format the module made (`madeOf`),
 * `new Intl.DateTimeFormat(…)`.
 */
function isDateFormat(node: Expression): boolean {
  return madeOf(node).some(({ value }) => {
    const isMade = isNewExpression(value) || isCallExpression(value);
    return isMade && globalCallee(insideOf(value.expression)) === 'Intl.DateTimeFormat';
  });
}

/** What `member`, a member read, reads that answers otherwise. */
function memberRead(member: Member): string | undefined {
  const name = memberName(member) ?? '';
  if (LOCALE.has(name) || LOCAL_DATE.has(name)) {
    const read = callOf(member) === undefined ? `reads \`${name}\`` : `calls \`${name}()\``;
    return `${read}, of the time zone or the locale where it runs`;
  }
  if (WORDS.has(name) && isCaught(member.expression)) {
    return name === 'stack'
      ? 'reads `stack` of an error, of the frames it was made in, which each engine writes otherwise'
      : `reads \`${name}\` of an error it did not make, whose words each engine writes otherwise`;
  }
  if (BUNDLED.has(name) && namesFunction(member.expression)) {
    return `reads \`${name}\` of a function, which each side's bundle writes otherwise`;
  }
  // The present, of a date's format given no date.
  const isAsked = name === 'toString' || (PRESENT.has(name) && isDateFormat(member.expression));
  return isAsked ? CLOSED_UNTRACKED.untrackedAt(member) : undefined;
}

/** What `node` writes as text: what `String` is given, a template's parts, the operands of `+`. */
function writtenAsText(node: Node): readonly Expression[] {
  if (isCallExpression(node)) {
    return globalCallee(node.expression) === 'String' ? node.arguments : [];
  }
  if (isTemplateExpression(node) && !isTaggedTemplateExpression(node.parent)) {
    return node.templateSpans.map((span) => span.expression);
  }
  return isBinaryExpression(node) && ADDING.has(node.operatorToken.kind)
    ? [node.left, node.right]
    : [];
}

/** What `node` writes as text that each engine, each side's bundle or each time zone writes otherwise. */
function textRead(node: Node): string | undefined {
  const texts = writtenAsText(node);
  if (texts.some((each) => isCaught(each))) {
    return 'writes an error it did not make as text, whose words each engine writes otherwise';
  }
  return texts.some((each) => namesFunction(each))
    ? "writes a function as text, which each side's bundle writes otherwise"
    : CLOSED_UNTRACKED.untrackedAt(node);
}

/** What the code at `node` reads that answers otherwise. */
function readAt(node: Node): string | undefined {
  if (isIdentifier(node)) {
    return globalRead(node);
  }
  if (isMetaProperty(node) && node.keywordToken === SyntaxKind.ImportKeyword) {
    return 'reads `import.meta`, of the bundle it runs in';
  }
  return isMember(node) ? memberRead(node) : textRead(node);
}

/** What makes `sourceFile`, a `shared` module, answer otherwise (see above); none of a settled one. */
export function closedUnsettled(sourceFile: SourceFile): string | undefined {
  const { writtenAt } = closedKept({
    ...NO_DRIZZLE,
    holders: () => [],
    parse: () => sourceFile,
    targetOf: (): string | undefined => undefined,
  });
  const keptAt = (node: Node): string | undefined => {
    const written = isSourceFile(node) ? undefined : writtenAt(node);
    const name = written !== undefined && writesPlainly(node) ? written : ownWrittenAt(node);
    return name !== undefined && runsAgain(node)
      ? `keeps what a function of its writes between calls, \`${name.text}\``
      : undefined;
  };
  return firstIn(
    [sourceFile],
    (node) => readAt(node) ?? keptAt(node),
    () => false,
  );
}

/**
 * Whether the code at `node` writes in place what a module holds, as `writtenAtNode` reads a write,
 * read once.
 */
function writesHeld(node: Node): boolean {
  let writes = WRITES.get(node);
  if (writes === undefined) {
    writes = writtenAtNode(node, NO_DRIZZLE) !== undefined;
    WRITES.set(node, writes);
  }
  return writes;
}

/**
 * Whether `identifier`, an import of a `shared` module's, is written where it stands: whether a node
 * around it writes in place, as `writtenAtNode` reads a write (`closed-kept.ts`), what is plainly it,
 * or a member of it (`closed-settled-writes.ts`), or writes it by a form of an import's alone
 * (`closed-settled-imports.ts`).
 */
export function closedIsWrittenAt(identifier: Identifier): boolean {
  for (let at: Node = identifier.parent; !isSourceFile(at); at = at.parent) {
    const isWritten = writesPlainly(at, identifier) && writesHeld(at);
    if (isWritten || importWrittenAt(at, identifier)) {
      return true;
    }
  }
  return false;
}
