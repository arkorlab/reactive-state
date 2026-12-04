import {
  type CallExpression,
  type Expression,
  isAssignmentOperator,
  isBinaryExpression,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isNewExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isTaggedTemplateExpression,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  type NewExpression,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isErased, KEY_READERS, patternKey, useOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedKeyNames } from './framed-keys.ts';
import {
  directHolderName,
  globalPath,
  globalReference,
  heldWhole,
  INHERITED,
  isAmbientDeclaration,
  loadsRuntimeModule,
  type Reference,
} from './native-prototype-globals.ts';
import { numericKey } from './native-prototype-numeric-keys.ts';
import { isBlockScoped } from './scope.ts';
import { isScript } from './typescript.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';

/**
 * Whether what an array or an object inherits holds nothing at a number's key, as an application's
 * modules show it: none writes or defines a key on `Array.prototype` or `Object.prototype` but by a
 * name, nor reaches them otherwise — by `__proto__` or a legacy accessor method, by a native that
 * answers what a value inherits or reads a key it is given, by a `prototype` or a `constructor`
 * read off what it cannot name, by the constructors or the global object handed on, by code made of
 * text — nor changes `Symbol`, whose symbols a key names apart from every number; nor reads a
 * member by a key it cannot read, which may answer a prototype, but as it may read one. A number
 * then selects an array's own element, or nothing it inherits; and a name an element lacks, what a
 * module writes of that name on a prototype (`prototypeFieldNames`).
 */

/** What a reference may be called as where it stands for none of code, a maker or a prototype. */
const CALLED: ReadonlySet<Reference> = new Set(['constructor', 'reader', 'symbol']);

/** The members of a function that call it with what they are given, `Function.call(…)`. */
const CALLERS: ReadonlySet<string> = new Set(['apply', 'bind', 'call']);

/**
 * What a module's code does to what values inherit: whether it may write a prototype's number key
 * or reach a prototype (`reaches`), and the names it writes on a prototype — none where it may
 * write one it cannot read.
 */
interface Scan {
  reaches: boolean;
  names: Set<string> | undefined;
  /** Whether it writes a symbol a read may run on a prototype: `Symbol.iterator` and the like. */
  hooks: boolean;
  /** Whether it hands React a member read by a key it cannot read to render as a child. */
  rendered: boolean;
}

/** The names of what a read may run of a value: what awaits, prints or converts it calls. */
const HOOK_NAMES: ReadonlySet<string> = new Set(['then', 'toString', 'valueOf']);

/** The well-known symbols of what a read may run of a value: what iterates or converts it calls. */
const HOOK_SYMBOLS: ReadonlySet<string> = new Set(['asyncIterator', 'iterator', 'toPrimitive']);

/** The names of `Symbol`'s well-known symbol properties, apart from `Symbol.length` and `name`. */
const WELL_KNOWN_SYMBOLS: ReadonlySet<string> = new Set([
  'asyncDispose',
  'asyncIterator',
  'dispose',
  'hasInstance',
  'isConcatSpreadable',
  'iterator',
  'match',
  'matchAll',
  'replace',
  'search',
  'species',
  'split',
  'toPrimitive',
  'toStringTag',
  'unscopables',
]);

/** The keys that reach what a value inherits, or define on what has them a key of a name given. */
const REACHING: ReadonlySet<string> = new Set([
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  '__proto__',
]);

/** The keys a native that reads a key it is given reaches a prototype or a constructor by. */
const REACHING_READS: ReadonlySet<string> = new Set([...REACHING, 'constructor', 'prototype']);

/** The global paths that answer a symbol, which names no prototype and no constructor. */
const SYMBOLS: ReadonlySet<string> = new Set(['Symbol', 'Symbol.for']);

/** What a bigint index's key spells: digits a sign may lead; a number's spells as `Number` does. */
const DIGITS = /^-?\d+$/u;

/** What holds a target an assignment or a loop takes a value into: a pattern's parts. */
const TARGET_HOLDERS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrayLiteralExpression,
  SyntaxKind.ObjectLiteralExpression,
  SyntaxKind.PropertyAssignment,
  SyntaxKind.ShorthandPropertyAssignment,
  SyntaxKind.SpreadAssignment,
  SyntaxKind.SpreadElement,
]);

/** The operators that compare what they are given as it is, which runs nothing of either. */
const STRICT: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
]);

/**
 * The operators that compare what they are given loosely, which convert an object compared with a
 * primitive: they run its `Symbol.toPrimitive`, `valueOf` or `toString` on it.
 */
const LOOSE: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
]);

/**
 * What stands for a native function, whose `Symbol.hasInstance` is `Function.prototype`'s, which
 * no code may change; one of its own is defined by handing it on, as `handedOn` judges.
 */
const NATIVE_FUNCTIONS: ReadonlySet<Reference> = new Set([
  'code',
  'constructor',
  'reader',
  'symbol',
]);

/** Whether each module's application leaves the prototypes' number keys alone. */
const QUIET = new WeakMap<SourceFile, boolean>();

/** The names each module's application writes on a prototype; none where one it cannot read. */
const NAMES = new WeakMap<SourceFile, ReadonlySet<string> | undefined>();

/** What each module's code does to what values inherit, read once. */
const SCANS = new WeakMap<SourceFile, Scan>();

/**
 * Records, for each module of the application whose modules `files` are, whether they all leave
 * what arrays and objects inherit without a number's key; a module two applications share keeps
 * the answer of either that does not.
 */
export function rememberPrototypeSlots(
  files: Iterable<string>,
  parse: (file: string) => SourceFile,
): void {
  const sources = [...files].filter((file) => isScript(file)).map((file) => parse(file));
  const scans = sources.map((source) => scanned(source));
  let names: ReadonlySet<string> | undefined = new Set();
  for (const scan of scans) names = joinedNames(names, scan.names);
  const known = names;
  // What React renders runs no code of the application's where no prototype holds a hook it reads.
  const hooked = known === undefined || scans.some((scan) => scan.hooks) || holdsHook(known);
  const quiet =
    scans.every((scan) => !scan.reaches) && !(hooked && scans.some((scan) => scan.rendered));
  for (const source of sources) {
    QUIET.set(source, quiet && QUIET.get(source) !== false);
    NAMES.set(source, joinedNames(NAMES.has(source) ? NAMES.get(source) : new Set(), names));
  }
}

/** The names either holds; none where either is none: one may write a name it cannot read. */
function joinedNames(
  left: ReadonlySet<string> | undefined,
  right: ReadonlySet<string> | undefined,
): ReadonlySet<string> | undefined {
  if (left === undefined || right === undefined) return undefined;
  const joined = new Set(left);
  for (const name of right) joined.add(name);
  return joined;
}

/**
 * The names a module of the application of `source` writes on a prototype, which an element
 * that lacks the name inherits (`rememberPrototypeSlots`); none where one may write a name it
 * cannot read, or of a module no application recorded.
 */
export function prototypeFieldNames(source: SourceFile): ReadonlySet<string> | undefined {
  return NAMES.get(source);
}

/**
 * Whether the application of `source` leaves what arrays and objects inherit without a number's
 * key (`rememberPrototypeSlots`); none of a module no application recorded.
 */
export function prototypeSlotsQuiet(source: SourceFile): boolean {
  return QUIET.get(source) === true;
}

/** What a module's code does to what values inherit (`Scan`), read once. */
function scanned(source: SourceFile): Scan {
  const known = SCANS.get(source);
  if (known !== undefined) return known;
  const scan: Scan = { reaches: false, names: new Set(), hooks: false, rendered: false };
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined && !scan.reaches; node = pending.pop()) {
    if (isErased(node) || isAmbientDeclaration(node)) continue;
    scan.reaches = reaches(node, scan);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  SCANS.set(source, scan);
  return scan;
}

/**
 * Whether `node` may write a key of a number, or one the compile cannot read, on a prototype an
 * array inherits, or reaches one otherwise than by its name; `scan` keeps the names it writes on
 * one.
 */
function reaches(node: Node, scan: Scan): boolean {
  const key = frameMemberName(node) ?? patternKey(node);
  if ((key !== undefined && REACHING.has(key)) || readsInherited(node) || loadsRuntimeModule(node))
    return true;
  const path = globalPath(node);
  const reference = path === undefined ? localReference(node, key) : globalReference(path);
  return reference !== undefined && handedOn(node, reference, scan);
}

/**
 * What a read of no global (`globalPath`) stands for: a `prototype` or a `constructor` read off
 * what the compile cannot name, or a member read by a key it cannot read, which may be either,
 * `[][key]`, but by a number or a symbol.
 */
function localReference(node: Node, key: string | undefined): Reference | undefined {
  if (key === 'prototype' || unreadableAccess(node)) return 'prototype';
  return key === 'constructor' ? 'maker' : undefined;
}

/**
 * Whether a read of what `reference` stands for is used so that a prototype's number key may be
 * written: of a prototype, but to read or write a member of it by a name other than a number's,
 * not called on it, or to borrow a method of it, `Array.prototype.slice.call(…)`, to write into it,
 * or for React to render it; of a constructor, but to read a member by a name, call, construct or
 * extend it; of what made a value or makes code of text, but to read a member that does not run it,
 * or to run a maker of no argument; of the global object, but to read a member by a name or to hold
 * it in a constant no export hands on, whose reads are judged alike; of a reader, but to call it
 * (`readsInherited`); of `Symbol`, but to call it or read a member by a name it does not write,
 * which keeps a symbol key apart from a number's (`symbolKey`); of another prototype, never, but
 * `scan` keeps the names written on it — each but compared or tested so that nothing runs on it
 * (`compared`).
 */
function handedOn(node: Node, reference: Reference, scan: Scan): boolean {
  const { at, parent } = useOf(node);
  if (compared(parent, at, reference)) return false;
  if (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
  )
    return memberHandedOn(parent, reference, scan);
  if (reference === 'inherited') {
    // What it hands on may install a field of any name there.
    if (!called(parent, at)) scan.names = undefined;
    return false;
  }
  // React renders a child of a fragment or of a browser element, and writes no key on it; a write
  // into the member reads nothing of it.
  if (reference === 'prototype' && renderedChild(parent)) {
    scan.rendered = true;
    return false;
  }
  if (reference === 'prototype' && plainlyWritten(node)) return false;
  if (called(parent, at)) return calleeHandedOn(parent, reference);
  if (isExpressionWithTypeArguments(parent)) return reference !== 'constructor';
  return reference !== 'global' || directHolderName(node) === undefined || !heldWhole(parent, at);
}

/** Whether `at` is what a call or a construction runs. */
function called(parent: Node, at: Node): parent is CallExpression | NewExpression {
  return (isCallExpression(parent) || isNewExpression(parent)) && parent.expression === at;
}

/**
 * Whether what `reference` stands for, run by `call`, may reach a prototype or make code of text: a
 * maker given anything, which may be `Function`; what makes code; a prototype a method runs on.
 */
function calleeHandedOn(call: CallExpression | NewExpression, reference: Reference): boolean {
  if (reference === 'maker') return (call.arguments?.length ?? 0) > 0;
  return isCallExpression(call) ? !CALLED.has(reference) : reference !== 'constructor';
}

/**
 * Whether a member read off what `reference` stands for may reach a prototype's number key; `scan`
 * keeps the name it writes on a prototype, or that it may write one it cannot read.
 */
function memberHandedOn(member: Node, reference: Reference, scan: Scan): boolean {
  if (reference === 'reader' || reference === 'loader') return true;
  const key = frameMemberName(member);
  const named =
    key !== undefined ||
    (isElementAccessExpression(member) && symbolKey(member.argumentExpression));
  if (reference === 'symbol') return !named || writtenMember(member);
  // A member of what makes code, or of what made a value, that runs it: `Function.call(…)`.
  if (reference === 'code' || reference === 'maker')
    return !named || calledOn(member) || CALLERS.has(key ?? '');
  if (reference === 'inherited' || reference === 'prototype')
    keepWrittenName(member, { key, named, inherited: reference === 'inherited' }, scan);
  if (reference === 'inherited') return false;
  if (reference !== 'prototype') return !named;
  return !named || (key !== undefined && numericName(key)) || calledOn(member);
}

/**
 * Keeps in `scan` the name a member of a prototype is written by; of another prototype than an
 * array's, that any may be where its member is read by a key the compile cannot read, or runs.
 */
function keepWrittenName(
  member: Node,
  read: { readonly key: string | undefined; readonly named: boolean; readonly inherited: boolean },
  scan: Scan,
): void {
  if (!read.named || calledOn(member)) {
    if (read.inherited) scan.names = undefined;
  } else if (writtenMember(member)) {
    if (read.key !== undefined) scan.names?.add(read.key);
    else if (isElementAccessExpression(member) && hookSymbol(member.argumentExpression))
      scan.hooks = true;
  }
}

/** Whether `names` holds a name of what a read may run (`HOOK_NAMES`). */
function holdsHook(names: ReadonlySet<string>): boolean {
  for (const name of HOOK_NAMES) if (names.has(name)) return true;
  return false;
}

/** Whether `key` answers a well-known symbol a read may run (`HOOK_SYMBOLS`), or a constant's. */
function hookSymbol(key: Expression): boolean {
  const value = heldConstant(key);
  const path = value === undefined ? undefined : globalPath(value);
  return path?.length === 2 && path[0] === 'Symbol' && HOOK_SYMBOLS.has(path[1] ?? '');
}

/**
 * Whether code writes `member` by a plain assignment alone — `=`, a pattern of one, a loop's head —
 * or deletes it: no count, no compound or logical assignment, which read the value first and may
 * run what converts it.
 */
function plainlyWritten(member: Node): boolean {
  let { at, parent } = useOf(member);
  while (TARGET_HOLDERS.has(parent.kind)) ({ at, parent } = useOf(parent));
  if (isBinaryExpression(parent))
    return parent.left === at && parent.operatorToken.kind === SyntaxKind.EqualsToken;
  if (isForOfStatement(parent) || isForInStatement(parent)) return parent.initializer === at;
  return isDeleteExpression(parent);
}

/**
 * Whether `node` reads a member by a key the compile cannot read that may name a prototype or what
 * reaches one — no number's, no symbol's, none of names it reads all of that reach neither.
 */
function unreadableAccess(node: Node): boolean {
  if (!isElementAccessExpression(node) || frameMemberName(node) !== undefined) return false;
  const key = node.argumentExpression;
  if (numericKey(key) || symbolKey(key)) return false;
  const names = framedKeyNames(key);
  return names?.every((name) => !REACHING_READS.has(name)) !== true;
}

/** Whether a JSX expression is a child React renders itself: a fragment's, a browser element's. */
function renderedChild(expression: Node): boolean {
  if (!isJsxExpression(expression)) return false;
  const owner = expression.parent;
  if (isJsxFragment(owner)) return true;
  if (!isJsxElement(owner)) return false;
  const tag = owner.openingElement.tagName;
  return isIdentifier(tag) && /^[a-z]/u.test(tag.text);
}

/**
 * Whether `key` may name what a number or a bigint selects: what `Number` spells of it, or digits
 * a sign may lead — a bigint's spelling, `'1000000000000000000000'`, which `Number` spells apart.
 */
function numericName(key: string): boolean {
  return String(Number(key)) === key || DIGITS.test(key);
}

/** Whether code writes `member`: assigns it, counts it, deletes it, or takes a value into it. */
function writtenMember(member: Node): boolean {
  let { at, parent } = useOf(member);
  // A pattern an assignment or a loop takes apart writes each target it holds.
  while (TARGET_HOLDERS.has(parent.kind)) ({ at, parent } = useOf(parent));
  if (isBinaryExpression(parent))
    return parent.left === at && isAssignmentOperator(parent.operatorToken.kind);
  if (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent))
    return (
      parent.operator === SyntaxKind.PlusPlusToken || parent.operator === SyntaxKind.MinusMinusToken
    );
  if (isForOfStatement(parent) || isForInStatement(parent)) return parent.initializer === at;
  return isDeleteExpression(parent);
}

/** Whether `key` answers a symbol: `Symbol(…)`, `Symbol.for(…)`, a well-known one, a constant's. */
function symbolKey(key: Expression): boolean {
  const value = heldConstant(key);
  if (value === undefined) return false;
  const path = globalPath(isCallExpression(value) ? unwrapped(value.expression) : value);
  if (path === undefined) return false;
  return isCallExpression(value)
    ? SYMBOLS.has(path.join('.'))
    : path.length === 2 && path[0] === 'Symbol' && WELL_KNOWN_SYMBOLS.has(path[1] ?? '');
}

/** What `key` is where it is written, or what a block-scoped constant holds; none of a `var`. */
function heldConstant(key: Expression): Expression | undefined {
  const value = unwrapped(key);
  if (!isIdentifier(value)) return value;
  const variable = declaringOf(value)?.variable;
  const held =
    variable !== undefined &&
    isVariableDeclaration(variable) &&
    isVariableDeclarationList(variable.parent) &&
    isBlockScoped(variable.parent) &&
    assignedTo(variable).length === 0
      ? variable.initializer
      : undefined;
  return held === undefined ? undefined : unwrapped(held);
}

/**
 * Whether `node` calls a native that answers what a value inherits, or one that reads a key it is
 * given (`KEY_READERS`) by one that reaches a prototype or a constructor, or one it cannot read.
 */
function readsInherited(node: Node): boolean {
  if (!isCallExpression(node)) return false;
  const path = globalPath(unwrapped(node.expression))?.join('.') ?? '';
  if (INHERITED.has(path)) return true;
  if (!KEY_READERS.has(path)) return false;
  const [, key] = node.arguments;
  const names = key === undefined ? undefined : framedKeyNames(key);
  return names?.every((name) => !REACHING_READS.has(name)) !== true;
}

/** Whether a member read is called as a method of what it is read off. */
function calledOn(member: Node): boolean {
  const { at, parent } = useOf(member);
  return (
    (isCallExpression(parent) && parent.expression === at) ||
    (isTaggedTemplateExpression(parent) && parent.tag === at)
  );
}

/**
 * Whether `at`, which `reference` stands for, is compared or tested so that nothing runs on it: by
 * `===` or `!==`, by `typeof`, by `==` or `!=` with `null` or `undefined` (`nullish`), asked of a
 * key (`in`), or, a native function, asked of an instance (`instanceof`). Another loose comparison,
 * and `instanceof` of another, may run a hook of what it converts or asks — `valueOf`,
 * `Symbol.hasInstance` — with it as `this`, which writes a prototype's key where it is one.
 */
function compared(parent: Node, at: Node, reference: Reference): boolean {
  if (isTypeOfExpression(parent)) return true;
  if (!isBinaryExpression(parent)) return false;
  const kind = parent.operatorToken.kind;
  if (STRICT.has(kind)) return true;
  if (LOOSE.has(kind)) return nullish(parent.left === at ? parent.right : parent.left);
  if (parent.right !== at) return false;
  return (
    kind === SyntaxKind.InKeyword ||
    (kind === SyntaxKind.InstanceOfKeyword && NATIVE_FUNCTIONS.has(reference))
  );
}

/** Whether `value` is `null` or `undefined`, which loose equality answers without converting. */
function nullish(value: Expression): boolean {
  const operand = unwrapped(value);
  return operand.kind === SyntaxKind.NullKeyword || globalPath(operand)?.join('.') === 'undefined';
}
