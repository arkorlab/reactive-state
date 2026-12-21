import {
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isBinaryExpression,
  isCallExpression,
  isComputedPropertyName,
  isDeleteExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  isTypeOfExpression,
  isVariableDeclaration,
  isVoidExpression,
  type NewExpression,
  type Node,
  type ObjectLiteralElementLike,
  type PropertyAccessExpression,
  type PropertyName,
  SyntaxKind,
} from 'typescript/ast';

import { literalName } from './bounded.ts';
import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import { runsInBrowser, runsOffServer } from './closed-browser.ts';
import { globalNamed } from './closed-untracked-names.ts';
import { runsOnWrite } from './column-defaults.ts';
import { firstIn } from './first-runs.ts';
import { fixedIntlLocale } from './intl-locales.ts';
import type { SharingSession } from './readings.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * What a route's code reads that nothing tracks, and what of a component's browser part runs in the
 * browser alone, by a closed rule (`CLOSED_UNTRACKED`): a list of the forms it takes, each read off
 * the node where it stands, following no call and no name. A global is read by its name — any the
 * file declares nothing of, but the language's own and those the platforms hold alike (`BUILT_INS`,
 * `PLATFORM_ALIKE`), less those of the host — and of those it takes, the forms of the clock, of
 * chance, of the locale and of the time zone the specification names: `Date.now()`,
 * `Math.random()`, `toLocaleString()`, `getHours()`. A class of `Intl` made there of a locale the
 * code writes, and a date's of a time zone it writes too, answers everyone alike; of a date's format that writes the present, given none,
 * the rule reads the calls that show it, and not a date that is `undefined` as it runs (a known
 * limit, `AGENTS.md`). The code of the browser alone is a function written in place where React
 * hands it to the browser: an event's, a ref's or a form's action's attribute, of any element, an
 * effect; and a function a `const` or a declaration holds — written there, or handed to
 * `useCallback`, which hands it back — each read of whose name, in the function it stands in or, of
 * a module's top level that exports none of it, in the module, stands in such code
 * (`closed-browser.ts`); the rest of a browser part runs as it renders.
 */

/** What a read of the clock is said to read. */
const CLOCK = 'Date';

/** What a date made or read in the time zone where it runs is said to read. */
const LOCAL_TIME = 'Date.localTime';

/** What writing a date as text is said to read. */
const DATE_TEXT = 'writes a date as text of the time zone where it runs';

/**
 * The language's globals and the platforms' that answer of the host — its engine, what it
 * compiles, when it collects — none of which the rule takes.
 */
const HOST: ReadonlySet<string> = new Set([
  'Atomics',
  'eval',
  'FinalizationRegistry',
  'Function',
  'SharedArrayBuffer',
  'WeakRef',
  'WebAssembly',
]);

/**
 * What a read takes by its name beside the lists: a function's own `arguments`, `undefined`, and
 * `Temporal`, the language's own, which `BUILT_INS` does not name and whose clock is a form below.
 */
const ALSO: ReadonlySet<string> = new Set(['arguments', 'Temporal', 'undefined']);

/** The methods of the locale, by name: they answer of the locale or the time zone where they run. */
export const LOCALE: ReadonlySet<string> = new Set([
  'localeCompare',
  'toLocaleDateString',
  'toLocaleLowerCase',
  'toLocaleString',
  'toLocaleTimeString',
  'toLocaleUpperCase',
]);

/** A date's methods of local time, by name: its parts read or set, and its text, in local time. */
export const LOCAL_DATE: ReadonlySet<string> = new Set([
  'getDate',
  'getDay',
  'getFullYear',
  'getHours',
  'getMilliseconds',
  'getMinutes',
  'getMonth',
  'getSeconds',
  'getTimezoneOffset',
  'getYear',
  'setDate',
  'setFullYear',
  'setHours',
  'setMilliseconds',
  'setMinutes',
  'setMonth',
  'setSeconds',
  'setYear',
  'toDateString',
  'toTimeString',
]);

/** A date format's methods, by name, which write the present where they are given no date. */
const WRITING: ReadonlySet<string> = new Set(['format', 'formatToParts']);

/** Text of a date alone, ISO's, which a one-argument `Date` reads in UTC. */
const ISO_DATE = /^(?:\d{4}|[+-]\d{6})(?:-\d{2}(?:-\d{2})?)?$/u;
/** The date of ISO's text of a date and a time. */
const ISO_DAY = /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}$/u;
/** The time of ISO's text of a date and a time, of an offset written. */
const ISO_CLOCK = /^\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2})$/u;

/**
 * How the code uses a global's read where it stands, past what wraps it alike (`useOf`): a member
 * read of it — by a name written, or by a key it computes (`name` none) — a call or a construction
 * of it, a test of what a value is (`typeof`, `instanceof`), or anything else: held, handed on.
 */
export type Use =
  | { readonly as: 'member'; readonly name: string | undefined; readonly read: Expression }
  | { readonly as: 'made'; readonly by: CallExpression | NewExpression }
  | { readonly as: 'tested' }
  | { readonly as: 'whole' };

/**
 * How the code uses `read`, a global's name, or a member of the global object that names one, where
 * it stands.
 */
export function useAs(read: Expression): Use {
  const { at, parent } = useOf(read);
  if (isPropertyAccessExpression(parent) && parent.expression === at) {
    return { as: 'member', name: parent.name.text, read: parent };
  }
  if (isElementAccessExpression(parent) && parent.expression === at) {
    return { as: 'member', name: literalName(parent), read: parent };
  }
  if ((isCallExpression(parent) || isNewExpression(parent)) && parent.expression === at) {
    return { as: 'made', by: parent };
  }
  const tested =
    isTypeOfExpression(parent) ||
    (isBinaryExpression(parent) &&
      parent.operatorToken.kind === SyntaxKind.InstanceOfKeyword &&
      parent.right === at);
  return tested ? { as: 'tested' } : { as: 'whole' };
}

/** The name of the member read of `node` where it stands: `timeStamp` of `new Event('x').timeStamp`. */
function memberOf(node: Expression): string | undefined {
  const { at, parent } = useOf(node);
  if (isPropertyAccessExpression(parent) && parent.expression === at) {
    return parent.name.text;
  }
  return isElementAccessExpression(parent) && parent.expression === at
    ? literalName(parent)
    : undefined;
}

/** Whether `node` writes a number: a numeric literal, negative too. */
function writesNumber(node: Expression): boolean {
  const value = insideOf(node);
  return (
    isNumericLiteral(value) ||
    (isPrefixUnaryExpression(value) &&
      value.operator === SyntaxKind.MinusToken &&
      isNumericLiteral(value.operand))
  );
}

/** Whether `node` writes text of an instant: ISO's of a date alone, or of a date-time of an offset. */
function writesInstant(node: Expression): boolean {
  const value = insideOf(node);
  if (!isStringLiteral(value) && !isNoSubstitutionTemplateLiteral(value)) {
    return false;
  }
  const { text } = value;
  const at = text.indexOf('T');
  return (
    !text.startsWith('-000000') &&
    (ISO_DATE.test(text) ||
      (at !== -1 && ISO_DAY.test(text.slice(0, at)) && ISO_CLOCK.test(text.slice(at + 1))))
  );
}

/** Whether `node` is a read of `Date`'s member `member`, the global's: `Date.UTC`. */
function isDateMember(node: Expression, member: string): boolean {
  const value = insideOf(node);
  return (
    isPropertyAccessExpression(value) &&
    value.name.text === member &&
    globalNamed(insideOf(value.expression)) === 'Date'
  );
}

/** Whether `node` is a date the code makes there: `new Date(…)`, of the global. */
function isMadeDate(node: Expression): boolean {
  const value = insideOf(node);
  return isNewExpression(value) && globalNamed(insideOf(value.expression)) === 'Date';
}

/**
 * What `new Date(…)` of `given` reads: the clock, given nothing or a spread; the time zone, given
 * parts or what may be text of local time — none of a number written, ISO's text of an instant, or
 * `Date.UTC(…)` there.
 */
function madeDate(given: readonly Expression[]): string | undefined {
  if (given.length === 0 || given.some((each) => isSpreadElement(each))) {
    return CLOCK;
  }
  const [first] = given;
  const value = first === undefined ? undefined : insideOf(first);
  const fixed =
    given.length === 1 &&
    value !== undefined &&
    (writesNumber(value) ||
      writesInstant(value) ||
      (isCallExpression(value) && isDateMember(value.expression, 'UTC')));
  return fixed ? undefined : LOCAL_TIME;
}

/**
 * What a read of `Date` reads: of `new Date(…)`, what it is given says (`madeDate`); of `Date.UTC`,
 * nothing; of `Date.parse`, the time zone, but called of ISO's text of an instant written there; of
 * a test, nothing; else — `Date.now`, `Date()`, `Date` held or handed on — the clock.
 */
function dateRead(use: Use): string | undefined {
  if (use.as === 'made' && isNewExpression(use.by)) {
    return madeDate(use.by.arguments ?? []);
  }
  if (use.as === 'tested' || (use.as === 'member' && use.name === 'UTC')) {
    return undefined;
  }
  if (use.as !== 'member' || use.name !== 'parse') {
    return CLOCK;
  }
  const { at, parent } = useOf(use.read);
  const [first] = isCallExpression(parent) && parent.expression === at ? parent.arguments : [];
  return first !== undefined && writesInstant(first) ? undefined : LOCAL_TIME;
}

/**
 * The key `name` gives an entry of an object written: its text, of a name, a literal or a literal
 * computed; none where the code computes it.
 */
function keyOf(name: PropertyName): string | undefined {
  if (isIdentifier(name)) {
    return name.text;
  }
  const key = isComputedPropertyName(name) ? insideOf(name.expression) : name;
  return isStringLiteral(key) || isNoSubstitutionTemplateLiteral(key) || isNumericLiteral(key)
    ? key.text
    : undefined;
}

/** Whether `entry`, of options written, may give `key`: of that key, of one computed, a spread. */
function mayGive(entry: ObjectLiteralElementLike, key: string): boolean {
  if (isSpreadAssignment(entry)) {
    return true;
  }
  const name = keyOf(entry.name);
  return name === undefined || name === key;
}

/** What the options `given` writes give `key`, by the last entry that may: none it does not write. */
function optionOf(given: Expression | undefined, key: string): Expression | undefined {
  const options = given === undefined ? undefined : insideOf(given);
  const entry =
    options !== undefined && isObjectLiteralExpression(options)
      ? options.properties.findLast((each) => mayGive(each, key))
      : undefined;
  return entry !== undefined && isPropertyAssignment(entry) && keyOf(entry.name) === key
    ? entry.initializer
    : undefined;
}

/**
 * What a read of `File` reads: the clock, which a file made of no `lastModified` takes — but of
 * `new File(…, …, { lastModified: 0 })`, a number written there in options of no spread, by the
 * last entry that may give it, and of a test.
 */
function fileRead(use: Use): string | undefined {
  if (use.as === 'tested') {
    return undefined;
  }
  const given = use.as === 'made' && isNewExpression(use.by) ? (use.by.arguments ?? []) : [];
  const options = given[2] === undefined ? undefined : insideOf(given[2]);
  const written = optionOf(options, 'lastModified');
  const dated =
    given.every((each) => !isSpreadElement(each)) &&
    options !== undefined &&
    isObjectLiteralExpression(options) &&
    options.properties.every((each) => !isSpreadAssignment(each)) &&
    written !== undefined &&
    writesNumber(written);
  return dated ? undefined : 'File.lastModified';
}

/** What a read of `URL` reads: chance, of `createObjectURL` or a key it computes; held, either. */
function urlRead(use: Use): string | undefined {
  if (use.as === 'member') {
    return use.name === undefined || use.name === 'createObjectURL'
      ? 'URL.createObjectURL'
      : undefined;
  }
  return use.as === 'whole' ? 'URL' : undefined;
}

/** The text `node` writes, where it writes one. */
export function textOf(node: Expression): string | undefined {
  const value = insideOf(node);
  return isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value) ? value.text : undefined;
}

/**
 * Whether the code takes a method off `made`, an object made there, and calls it elsewhere:
 * `new Intl.DateTimeFormat(…).format`, `const { format } = new Intl.DateTimeFormat(…)`.
 */
function isTakenOff(made: Expression): boolean {
  const { at, parent } = useOf(made);
  if (isVariableDeclaration(parent)) {
    return !isIdentifier(parent.name);
  }
  if (
    !(isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) ||
    parent.expression !== at
  ) {
    return false;
  }
  const method = useOf(parent);
  return !isCallExpression(method.parent) || method.parent.expression !== method.at;
}

/**
 * Whether `read`, a read of `Intl`'s member `name`, makes one of its classes there of a locale the
 * code writes, `'ja-JP'` or a list of such, of which the language knows one (`fixedIntlLocale`): of
 * none it answers of the host's. A date's, of a time zone it writes too, `{ timeZone: 'UTC' }`, and
 * none whose method is taken off there (`isTakenOff`), which writes the present wherever it is later
 * given no date.
 */
function isFixedFormat(name: string, read: Expression): boolean {
  const { at, parent } = useOf(read);
  if (!(isCallExpression(parent) || isNewExpression(parent)) || parent.expression !== at) {
    return false;
  }
  const [locale, options] = parent.arguments ?? [];
  if (!fixedIntlLocale(locale, `Intl.${name}`, textOf)) {
    return false;
  }
  if (name !== 'DateTimeFormat') {
    return true;
  }
  const zone = optionOf(options, 'timeZone');
  return zone !== undefined && textOf(zone) !== undefined && !isTakenOff(parent);
}

/**
 * What a read of `Intl` reads: the locale, of each of its members — but of
 * a class made there of a locale the code writes (`isFixedFormat`), and of a test, nothing.
 */
function intlRead(use: Use): string | undefined {
  if (use.as !== 'member' || use.name === undefined) {
    return use.as === 'tested' ? undefined : 'Intl';
  }
  return isFixedFormat(use.name, use.read) ? undefined : `Intl.${use.name}.locale`;
}

/** What a read of `Event` reads: the clock, of `timeStamp` of an event made there. */
function eventRead(use: Use): string | undefined {
  return use.as === 'made' && isNewExpression(use.by) && memberOf(use.by) === 'timeStamp'
    ? 'Event.timeStamp'
    : undefined;
}

/** The members of `RegExp` that read nothing of what a pattern matched. */
const APART: ReadonlySet<string> = new Set(['escape', 'prototype']);

/** What a read of what any pattern of the isolate matched last is said to read. */
const MATCHED = 'RegExp capture state';

/**
 * The members of `RegExp` that answer a group of what a pattern matched last, by name: read of
 * anything, they are taken for its, as `RegExp` is reached by more than its name —
 * `/a/.constructor.$1`, another module's name for it — and no other value has a member so named.
 */
const GROUPS: ReadonlySet<string> = new Set(['$1', '$2', '$3', '$4', '$5', '$6', '$7', '$8', '$9']);

/**
 * What a read of `RegExp` reads: what any pattern of the isolate matched last, which may be of
 * another visitor's text, by each member but those known to read none of it (`APART`) —
 * `RegExp.$1`, `RegExp.lastMatch`, one by a key it computes — and held whole, `const { $1 } = RegExp`.
 */
function patternRead(use: Use): string | undefined {
  const isApart = use.as === 'member' && APART.has(use.name ?? '');
  return isApart || use.as === 'made' || use.as === 'tested' ? undefined : MATCHED;
}

/** What a read of a global reads where only its member `member` reads it, held whole too. */
function memberInput(use: Use, member: string, answer: string): string | undefined {
  const other = use.as === 'member' && use.name !== undefined && use.name !== member;
  return other || use.as === 'tested' ? undefined : answer;
}

/** Of the globals the rule takes, the forms of the clock, of chance, of the locale and of what matched, by global. */
const FORMS: ReadonlyMap<string, (use: Use) => string | undefined> = new Map<
  string,
  (use: Use) => string | undefined
>([
  ['Date', (use) => dateRead(use)],
  ['Event', (use) => eventRead(use)],
  ['File', (use) => fileRead(use)],
  ['Intl', (use) => intlRead(use)],
  ['Math', (use) => memberInput(use, 'random', 'Math.random')],
  ['RegExp', (use) => patternRead(use)],
  ['Temporal', (use) => memberInput(use, 'Now', 'Temporal.Now')],
  ['URL', (use) => urlRead(use)],
]);

/**
 * What a use of the global `name` reads, as `use` shows it: the global's name, where the rule takes
 * none of it — `process` but `process.env` — and of one it takes, what its form reads (`FORMS`).
 */
export function globalUse(name: string, use: Use): string | undefined {
  if (name === 'process') {
    return use.as === 'member' && use.name === 'env' ? undefined : name;
  }
  const taken =
    !HOST.has(name) && (BUILT_INS.has(name) || PLATFORM_ALIKE.has(name) || ALSO.has(name));
  return taken ? FORMS.get(name)?.(use) : name;
}

/**
 * What `read`, a name, reads of a global: none of a name a declaration around it gives, or of no
 * binding's (`globalNamed`); else what its use reads (`globalUse`).
 */
function globalRead(read: Identifier): string | undefined {
  const name = globalNamed(read);
  return name === undefined ? undefined : globalUse(name, useAs(read));
}

/** Whether `node`, a member read, stands where the code writes it, or deletes it, and reads nothing. */
function writesMember(node: Expression): boolean {
  const { at, parent } = useOf(node);
  return (
    isDeleteExpression(parent) ||
    (isBinaryExpression(parent) &&
      parent.operatorToken.kind === SyntaxKind.EqualsToken &&
      parent.left === at)
  );
}

/** Whether `method`, a method read, is called of nothing, of `undefined` written, or of a spread. */
function isCalledOfNone(method: Expression): boolean {
  const { at, parent } = useOf(method);
  if (!isCallExpression(parent) || parent.expression !== at) {
    return false;
  }
  const [given] = parent.arguments;
  if (given === undefined || isSpreadElement(given)) {
    return true;
  }
  const value = insideOf(given);
  return isVoidExpression(value) || globalNamed(value) === 'undefined';
}

/** The name of the member `node` reads, where the code writes it. */
function nameRead(node: ElementAccessExpression | PropertyAccessExpression): string | undefined {
  return isPropertyAccessExpression(node) ? node.name.text : literalName(node);
}

/**
 * What a member read reads by the method's name: the locale's (`LOCALE`), local time's
 * (`LOCAL_DATE`), the clock, of a format that is given no date (`WRITING`), and a date's text,
 * `toString` of a date made there.
 */
function memberRead(node: ElementAccessExpression | PropertyAccessExpression): string | undefined {
  const name = nameRead(node);
  if (name === undefined || writesMember(node)) {
    return undefined;
  }
  if (LOCALE.has(name)) {
    return `reads \`${name}\`, of the time zone or the locale where it runs`;
  }
  if (GROUPS.has(name)) {
    // Of `RegExp` by its name, the read of the name says it already.
    return globalNamed(insideOf(node.expression)) === 'RegExp' ? undefined : MATCHED;
  }
  if (LOCAL_DATE.has(name)) {
    return LOCAL_TIME;
  }
  if (WRITING.has(name) && isCalledOfNone(node)) {
    return `reads \`${name}\` of no date, the present where a date's format answers it`;
  }
  return name === 'toString' && isMadeDate(node.expression) ? DATE_TEXT : undefined;
}

/**
 * What `node` reads of a date made there written as text: `String(new Date(0))`, a template's
 * part, `${new Date(0)}`, an operand of `+`.
 */
function datedText(node: Node): string | undefined {
  let dated = false;
  if (isCallExpression(node)) {
    const [first] = node.arguments;
    dated =
      first !== undefined &&
      globalNamed(insideOf(node.expression)) === 'String' &&
      isMadeDate(first);
  } else if (isTemplateExpression(node)) {
    dated = node.templateSpans.some((span) => isMadeDate(span.expression));
  } else if (
    isBinaryExpression(node) &&
    (node.operatorToken.kind === SyntaxKind.PlusToken ||
      node.operatorToken.kind === SyntaxKind.PlusEqualsToken)
  ) {
    dated = isMadeDate(node.left) || isMadeDate(node.right);
  }
  return dated ? DATE_TEXT : undefined;
}

/** What `node` reads that nothing tracks, by its name and its form alone. */
function untrackedAt(node: Node): string | undefined {
  if (isIdentifier(node)) {
    return globalRead(node);
  }
  if (isPropertyAccessExpression(node) || isElementAccessExpression(node)) {
    return memberRead(node);
  }
  return datedText(node);
}

/**
 * What `node` reads that nothing tracks and that another render of the same browser may read
 * otherwise, as the checks of a client boundary's plan ask it (`Readings.boundaries`): what
 * `untrackedAt` finds, but by the name of a method of the locale's or of local time, which answer a
 * value alike at each — `day.toLocaleDateString()`, `day.getDate()` — as the clock a value is made of
 * is found where it is read.
 */
export function changingAt(node: Node): string | undefined {
  const name =
    isPropertyAccessExpression(node) || isElementAccessExpression(node)
      ? nameRead(node)
      : undefined;
  return name !== undefined && (LOCALE.has(name) || LOCAL_DATE.has(name))
    ? undefined
    : untrackedAt(node);
}

/**
 * The first of what `untrackedAt` finds among `nodes` that runs (`firstIn`): with
 * `outsideFunctions`, outside the code of the browser alone (`runsInBrowser`); else outside the
 * functions a column builder of Drizzle's runs on a write (`runsOnWrite`).
 */
function untrackedIn(nodes: readonly Node[], outsideFunctions: boolean): string | undefined {
  return firstIn(nodes, untrackedAt, outsideFunctions ? runsInBrowser : runsOnWrite);
}

/**
 * The closed rule's answers of what nothing tracks (`SharingSession`): what a node reads
 * (`untrackedAt`); the first of it among nodes, in document order, outside the types, the imports
 * and the exports of names (`firstIn`) — with `outsideFunctions`, outside the code of the browser
 * alone (`runsInBrowser`), else outside the functions a column builder of Drizzle's runs on a write
 * (`runsOnWrite`); what the server never runs (`runsOffServer`), by which what the code keeps between
 * calls is read: a Server Function is none of it, which one request runs and another's render reads
 * what it kept; and what no render runs (`runsInBrowser`), by which what a module a browser part renders
 * reads that nothing tracks is read: a Server Function among it,
 * `action={async () => { 'use server'; await fetch(…); }}`.
 */
export const CLOSED_UNTRACKED: Pick<
  SharingSession,
  'runsOffServer' | 'runsUnrendered' | 'untrackedAt' | 'untrackedIn'
> = {
  runsOffServer,
  runsUnrendered: runsInBrowser,
  untrackedAt,
  untrackedIn,
};
