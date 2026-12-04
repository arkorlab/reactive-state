import {
  type CallExpression,
  type ClassDeclaration,
  type ClassExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isCaseClause,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isDoStatement,
  isElementAccessExpression,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  isForStatement,
  isIdentifier,
  isIfStatement,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isStringLiteral,
  isSwitchStatement,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isTemplateSpan,
  isTypeNode,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
  isWhileStatement,
  type JsxExpression,
  type JsxTagNameExpression,
  type NewExpression,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
  SyntaxKind,
  type TemplateExpression,
  type VariableDeclaration,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { constantKey, frameMemberName } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { readsBinding } from './scope.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';
import { usesOf } from './write-handed-bound.ts';
import { sameNode } from './write-handed-formals.ts';
import type { Sight } from './write-handed-importers.ts';
import { superReachesBase } from './write-handed-native-super.ts';
import { assignedPattern } from './write-handed-patterns.ts';
import { referencesOf } from './write-handed-references.ts';
import { outerOf } from './write-handed-syntax.ts';
import { writtenBy } from './written.ts';

/**
 * Whether code may change what a constructor of the language's gives its instances
 * (`write-handed-methods.ts`, `write-handed-copies.ts`): a member of its prototype, or the
 * prototype an instance inherits.
 */

/**
 * The functions of the language's that read or set the prototype an object inherits, a descriptor
 * that reaches it, or an accessor of it, by their names: `__defineGetter__` and the like install one
 * on what they are called on, and answer one found on what it inherits.
 */
const PROTOTYPE_FUNCTIONS: ReadonlySet<string> = new Set([
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  'getOwnPropertyDescriptor',
  'getOwnPropertyDescriptors',
  'getPrototypeOf',
  'setPrototypeOf',
]);

/** The members whose read off a value may reach its prototype, or its constructor's. */
const PROTOTYPE_MEMBERS: ReadonlySet<string> = new Set(['__proto__', 'constructor']);

/** The text that, as a key or a name, may reach a prototype the code does not name. */
const PROTOTYPE_TEXT: ReadonlySet<string> = new Set([
  ...PROTOTYPE_FUNCTIONS,
  ...PROTOTYPE_MEMBERS,
  'prototype',
]);

/** The namespaces of the language's that hold the functions which reach a prototype. */
const PROTOTYPE_NAMESPACES: ReadonlySet<string> = new Set(['Object', 'Reflect']);

/** The names of the global object, which holds every global of the language's, the hosts' too. */
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['global', 'globalThis', 'self', 'window']);

/** The well-known symbols the language keeps on `Symbol`, where no code can replace them. */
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

/**
 * What a scan of the code in sight looks for (`nativeOpen`): the constructor `name`, and whether
 * `Symbol` stays the language's there (`symbols`), whose symbols then name no prototype by text.
 */
interface Watch {
  readonly name: string;
  readonly symbols: boolean;
}

/**
 * Whether code in sight may change what the language's constructor `name` — `Map`, `Set`,
 * `Object` — gives its instances, which stays closed only where nothing in sight may reach its
 * prototype: no read of the global, bare or off the global object, but to construct with it, to
 * extend it by a class, to test or type a value by it, to read a static member off it, or to read
 * — not write, by an assignment or a pattern, nor call on the prototype — a member of its
 * prototype; no read of `Object` or `Reflect` but such; no read of the global object —
 * `globalThis`, `window`, `global`, `self` — but to read a member off it by a name the compile
 * reads or by a symbol, to test its type, or to test whether it holds a key; no name of a function
 * that reaches a prototype — `getPrototypeOf`, `setPrototypeOf`, `getOwnPropertyDescriptor`,
 * `__defineGetter__` — in any position, an alias, a pattern's key, a hand-off; no text
 * `__proto__`, `constructor` or `prototype` the code may use as a key, written whole or joined of
 * parts, `'__' + 'proto__'`, nor a key the compile reads as such, a pattern's too; no `__proto__`
 * or `constructor` read off a value; no key the compile cannot read in a pattern; no member taken
 * by a key the compile cannot read off a value that may reach the prototype (`receiverReaches`),
 * that is written through or handed on (`valueEscapes`) — but by a symbol, where no code in sight
 * changes `Symbol` or a member of it (`symbolChanges`); no class whose base the compile cannot
 * prove its own that reaches the base by `super` but to construct with it, or in an instance
 * member to read a member of its prototype by name (`subclassOpens`). Where not every module is in
 * sight, any may.
 */
export function nativeOpen(name: string, sight: Sight): boolean {
  const { files } = sight;
  if (files === undefined) return true;
  const sources = files.map((file) => sight.reading.parse(file));
  const symbols = sources.every((source) => !someNode(source, symbolChanges));
  const watch = { name, symbols };
  return sources.some((source) => someNode(source, (node) => opens(node, watch)));
}

/**
 * Whether `found` holds of a node of the code of `source` that runs: a class's `extends` expression
 * too, though it sits among types; no type, its type arguments included.
 */
function someNode(source: SourceFile, found: (node: Node) => boolean): boolean {
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node) && !isExpressionWithTypeArguments(node)) continue;
    if (found(node)) return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/**
 * Whether `node` may change what `watch.name` gives its instances, or reach a prototype the code
 * does not name.
 */
function opens(node: Node, watch: Watch): boolean {
  if (isIdentifier(node)) return identifierOpens(node, watch);
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node))
    return PROTOTYPE_TEXT.has(node.text);
  if (isPropertyAccessExpression(node)) return PROTOTYPE_MEMBERS.has(node.name.text);
  if (isElementAccessExpression(node)) {
    const key = frameMemberName(node);
    if (key !== undefined) return PROTOTYPE_TEXT.has(key);
    // A symbol names no prototype member the code reaches by a string; any other unread key may.
    return !symbolKey(node, watch) && keyedOpens(node, watch);
  }
  // Text joined of parts, `'__' + 'proto__'`, is that text wherever it is a key.
  if (isBinaryExpression(node) || isTemplateExpression(node))
    return prototypeText(composedText(node));
  if (isCallExpression(node) && reflectiveRead(node.expression)) return reflectOpens(node, watch);
  if (isClassDeclaration(node) || isClassExpression(node)) return subclassOpens(node, watch);
  return patternOpens(node);
}

/**
 * Whether `callee` is `Reflect.get`, bare or off the global object, which reads a member of what it
 * is given by a key it is given, as a keyed read does.
 */
function reflectiveRead(callee: Expression): boolean {
  const at = unwrapped(callee);
  return isPropertyAccessExpression(at) && at.name.text === 'get' && reflectRead(at.expression);
}

/** Whether `at` reads the global `Reflect`, bare or off the global object (`globalObjectRead`). */
function reflectRead(at: Expression): boolean {
  const read = unwrapped(at);
  if (isIdentifier(read)) return globalOf(read) === 'Reflect';
  if (!isPropertyAccessExpression(read) && !isElementAccessExpression(read)) return false;
  return frameMemberName(read) === 'Reflect' && globalObjectRead(read.expression);
}

/**
 * Whether `at` is the global object: `globalThis`, `window`, `global` or `self`, through any number
 * of `const`s of the module's own that hold it, and of its own names read off it —
 * `globalThis.globalThis`, `window.self` (`globalHolder`).
 */
function globalObjectRead(at: Expression): boolean {
  const following = new Set<Node>();
  for (let read = globalHolder(unwrapped(at), following); read !== undefined;) {
    const global = isIdentifier(read) ? globalOf(read) : undefined;
    if (global !== undefined) return GLOBAL_OBJECTS.has(global);
    read = globalHolder(read, following);
  }
  return false;
}

/**
 * The expression `read` takes the global object from, one step on: itself where it reads a global;
 * the initializer of the `const` it reads, but one `following` holds already; what it reads the
 * global object off by one of its names; none of anything else.
 */
function globalHolder(read: Expression, following: Set<Node>): Expression | undefined {
  if (isPropertyAccessExpression(read) || isElementAccessExpression(read))
    return GLOBAL_OBJECTS.has(frameMemberName(read) ?? '') ? unwrapped(read.expression) : undefined;
  if (!isIdentifier(read)) return undefined;
  if (globalOf(read) !== undefined) return read;
  const held = constantInitializer(read);
  if (held === undefined || following.has(held)) return undefined;
  following.add(held);
  return unwrapped(held);
}

/**
 * Whether `call`, `Reflect.get(target, key)`, may reach a prototype of `watch.name` and change it,
 * as `target[key]` would (`keyedOpens`): a key the compile reads as text that may reach one, or one
 * it cannot read, but a symbol, whose value is written through or handed on; any call it cannot
 * read the target or the key of may.
 */
function reflectOpens(call: CallExpression, watch: Watch): boolean {
  const [target, key] = call.arguments;
  if (target === undefined || key === undefined) return true;
  if (isSpreadElement(target) || isSpreadElement(key)) return true;
  const text = constantKey(key);
  if (text !== undefined) return PROTOTYPE_TEXT.has(text);
  if (watch.symbols && symbolWritten(key)) return false;
  return receiverReaches(target, watch.name) && valueEscapes(outerOf(call), new Set());
}

/** Whether `text`, a key or a name the compile reads, may reach a prototype the code does not name. */
function prototypeText(text: string | undefined): boolean {
  return text !== undefined && PROTOTYPE_TEXT.has(text);
}

/**
 * Whether `node`, a name, may reach a prototype: one of a function that reaches one, wherever it
 * stands; a read of `watch.name`, `Object` or `Reflect` but a closed one (`closedRead`); a read of
 * the global object but a closed one (`qualifiedOpens`).
 */
function identifierOpens(node: Identifier, watch: Watch): boolean {
  if (PROTOTYPE_FUNCTIONS.has(node.text)) return true;
  if (!readsBinding(node)) return false;
  const global = globalOf(node);
  if (global === undefined) return false;
  if (GLOBAL_OBJECTS.has(global)) return qualifiedOpens(node, watch);
  if (global !== watch.name && !PROTOTYPE_NAMESPACES.has(global)) return false;
  return !closedRead(node);
}

/**
 * Whether `at`, a read of the global object (`GLOBAL_OBJECTS`), may reach a prototype where it is
 * read, or each read of the `const` of the module's own it initializes (`usesOf`): a member read
 * off it by a name the compile reads that is `watch.name`, `Object` or `Reflect`, as the bare name
 * does (`closedRead`); the global object read off it, as it does itself; any use of it but to read
 * a member by a name the compile reads or by a symbol, to test its type, or to test whether it
 * holds a key — another alias, a hand-off, a key the compile cannot read.
 */
function qualifiedOpens(at: Node, watch: Watch): boolean {
  const uses = usesOf(at);
  return uses === undefined || uses.some((use) => qualifiedUseOpens(use, watch));
}

/** Whether `use`, a read of the global object, may reach a prototype (`qualifiedOpens`). */
function qualifiedUseOpens(use: Node, watch: Watch): boolean {
  const outer = outerOf(use);
  const { parent } = outer;
  if (isTypeOfExpression(parent)) return false;
  if (isBinaryExpression(parent)) return parent.operatorToken.kind !== SyntaxKind.InKeyword;
  if (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) return true;
  if (parent.expression !== outer) return true;
  if (symbolKey(parent, watch)) return false;
  const member = frameMemberName(parent);
  if (member === undefined) return true;
  if (GLOBAL_OBJECTS.has(member)) return qualifiedOpens(parent, watch);
  return (member === watch.name || PROTOTYPE_NAMESPACES.has(member)) && !closedRead(parent);
}

/**
 * Whether `member` is read by a symbol no code can have made a key of text: one as the code writes
 * it (`symbolKeyed`), where code in sight keeps `Symbol` the language's (`Watch`).
 */
function symbolKey(member: Node, watch: Watch): boolean {
  return watch.symbols && symbolKeyed(member);
}

/**
 * Whether `member` is read by a symbol as the code writes it: one `Symbol(…)` or `Symbol.for(…)`
 * makes there, a well-known one read off `Symbol` (`WELL_KNOWN_SYMBOLS`), or a `const` holding
 * such — not another member of `Symbol`, which code may have given it.
 */
function symbolKeyed(member: Node): boolean {
  return isElementAccessExpression(member) && symbolWritten(member.argumentExpression);
}

/** Whether `key`, what a key is written as, is a symbol as the code writes it (`symbolKeyed`). */
function symbolWritten(key: Expression): boolean {
  const written = unwrapped(key);
  const held = isIdentifier(written) ? constantInitializer(written) : written;
  const made = held === undefined ? undefined : unwrapped(held);
  if (made === undefined) return false;
  if (isPropertyAccessExpression(made))
    return symbolMember(made) && WELL_KNOWN_SYMBOLS.has(made.name.text);
  if (!isCallExpression(made)) return false;
  const maker = unwrapped(made.expression);
  if (isIdentifier(maker)) return globalOf(maker) === 'Symbol';
  return isPropertyAccessExpression(maker) && symbolMember(maker) && maker.name.text === 'for';
}

/** Whether `member` is read off the global `Symbol`. */
function symbolMember(member: PropertyAccessExpression): boolean {
  return globalOf(unwrapped(member.expression)) === 'Symbol';
}

/**
 * Whether `node`, a name, may change `Symbol` or what it holds: a read of the global `Symbol`, or
 * of the global object, but a kept one (`symbolUseKept`, `globalKept`).
 */
function symbolChanges(node: Node): boolean {
  if (!isIdentifier(node) || !readsBinding(node)) return false;
  const global = globalOf(node);
  if (global === 'Symbol') return !symbolUseKept(node);
  return global !== undefined && GLOBAL_OBJECTS.has(global) && !globalKept(node);
}

/**
 * Whether `at`, a read of `Symbol`, bare or off the global object, changes none of its members: a
 * call of it, a test of its type, a member read off it by name that nothing writes, called or not —
 * `Symbol.for(key)`, `Symbol.iterator`. A hand-off, an alias or a key the compile cannot read may.
 */
function symbolUseKept(at: Node): boolean {
  const outer = outerOf(at);
  const { parent } = outer;
  if (isCallExpression(parent) && parent.expression === outer) return true;
  if (isTypeOfExpression(parent)) return true;
  if (!isPropertyAccessExpression(parent) || parent.expression !== outer) return false;
  const member = outerOf(parent);
  return !sameNode(writtenBy(member.parent), member) && !assignedPattern(member);
}

/**
 * Whether `at`, a read of the global object, or each read of the `const` of the module's own it
 * initializes (`usesOf`), keeps `Symbol` the language's (`globalUseKept`).
 */
function globalKept(at: Node): boolean {
  return usesOf(at)?.every((use) => globalUseKept(use)) === true;
}

/**
 * Whether `use`, a read of the global object, keeps `Symbol` the language's: a test of its type or
 * of a key in it, a member read off it by a symbol or by a name the compile reads — `Symbol` kept
 * as the bare one is (`symbolUseKept`), the global object as itself — and nothing else.
 */
function globalUseKept(use: Node): boolean {
  const outer = outerOf(use);
  const { parent } = outer;
  if (isTypeOfExpression(parent)) return true;
  if (isBinaryExpression(parent)) return parent.operatorToken.kind === SyntaxKind.InKeyword;
  if (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) return false;
  if (parent.expression !== outer) return false;
  if (symbolKeyed(parent)) return true;
  const member = frameMemberName(parent);
  if (member === undefined) return false;
  if (GLOBAL_OBJECTS.has(member)) return globalKept(parent);
  return member !== 'Symbol' || symbolUseKept(parent);
}

/** Whether `key`, what a computed key is written as, is none of the text the compile can read. */
function unreadKey(key: Expression): boolean {
  const at = unwrapped(key);
  return !isStringLiteral(at) && !isNoSubstitutionTemplateLiteral(at);
}

/**
 * Whether `node`, a member of a pattern a declaration, a parameter or an assignment takes apart,
 * takes one by a key that may reach a prototype: one the compile cannot read, or one it reads as
 * such text, `{ constructor: Built }`.
 */
function patternOpens(node: Node): boolean {
  if (isBindingElement(node)) return takenOpens(node.propertyName, frameMemberName(node));
  if (!isPropertyAssignment(node) && !isShorthandPropertyAssignment(node)) return false;
  return assignedPattern(node.parent) && takenOpens(node.name, writtenArrayKey(node.name));
}

/** Whether a pattern takes a member by `key`, read as `taken`, that may reach a prototype. */
function takenOpens(key: Node | undefined, taken: string | undefined): boolean {
  if (key !== undefined && isComputedPropertyName(key) && unreadKey(key.expression)) return true;
  return prototypeText(taken);
}

/** How many `const`s one reading of text may read the text of before it answers none. */
const TEXT_BUDGET = 256;

/** The text each `const` holds, by its initializer, where a reading of it finished (`heldText`). */
const HELD_TEXT = new WeakMap<Node, { readonly text: string | undefined }>();

/**
 * One reading of text (`composedText`): the initializers of the `const`s it is following, which a
 * cycle reaches again, and of those it has read the text of, which `TEXT_BUDGET` bounds.
 */
interface TextReading {
  readonly following: ReadonlySet<Node>;
  readonly read: Set<Node>;
}

/** The longest a key that may reach a prototype is (`PROTOTYPE_TEXT`); longer text names none. */
const LONGEST_KEY = Math.max(...[...PROTOTYPE_TEXT].map((text) => text.length));

/**
 * The text `node` writes, joined of text written whole and of the `const`s that hold such —
 * `'__' + 'proto__'`, `` `__${part}__` `` — or none, in one reading of its own (`textOf`).
 */
function composedText(node: Expression): string | undefined {
  return textOf(node, { following: new Set(), read: new Set() });
}

/**
 * The text `node` writes (`composedText`), within `reading` (`heldText`): none past the longest key
 * that may reach a prototype (`keyLength`), which text that doubles would pass long before it grew
 * past what the language lets text be.
 */
function textOf(node: Expression, reading: TextReading): string | undefined {
  const at = unwrapped(node);
  if (isStringLiteral(at) || isNoSubstitutionTemplateLiteral(at)) return keyLength(at.text);
  if (isIdentifier(at)) return heldText(at, reading);
  if (isTemplateExpression(at)) return templateText(at, reading);
  if (!isBinaryExpression(at) || at.operatorToken.kind !== SyntaxKind.PlusToken) return undefined;
  const left = textOf(at.left, reading);
  const right = left === undefined ? undefined : textOf(at.right, reading);
  return left === undefined || right === undefined ? undefined : keyLength(left + right);
}

/** `text`, where it is no longer than a key that may reach a prototype (`LONGEST_KEY`). */
function keyLength(text: string): string | undefined {
  return text.length > LONGEST_KEY ? undefined : text;
}

/**
 * The text the `const` `name` reads holds (`textOf`), read once: what a finished reading of it
 * found serves every later one (`HELD_TEXT`), so text that joins a shared `const` with itself
 * costs one reading of it. None of one followed on the way, a cycle, and none where the reading
 * has read as many as it may (`TEXT_BUDGET`), which a later reading, given its own, reads again.
 */
function heldText(name: Identifier, reading: TextReading): string | undefined {
  const held = constantInitializer(name);
  if (held === undefined || reading.following.has(held)) return undefined;
  const known = HELD_TEXT.get(held);
  if (known !== undefined) return known.text;
  if (reading.read.size >= TEXT_BUDGET) return undefined;
  reading.read.add(held);
  const following = new Set([...reading.following, held]);
  const text = textOf(held, { following, read: reading.read });
  if (reading.read.size < TEXT_BUDGET) HELD_TEXT.set(held, { text });
  return text;
}

/** The text `template` writes, of its parts each joined as `textOf` joins them, bounded so. */
function templateText(template: TemplateExpression, reading: TextReading): string | undefined {
  let text = keyLength(template.head.text);
  for (const span of template.templateSpans) {
    const part = text === undefined ? undefined : textOf(span.expression, reading);
    if (text === undefined || part === undefined) return undefined;
    text = keyLength(text + part + span.literal.text);
  }
  return text;
}

/**
 * The constructors of the language's keyed collections, whose prototype a plain array or object
 * does not reach.
 */
const COLLECTION_NAMES: ReadonlySet<string> = new Set(['Map', 'Set', 'WeakMap', 'WeakSet']);

/**
 * Whether `member`, read by a key the compile cannot read — which may be `__proto__` — may reach a
 * prototype of `watch.name` and change it: its receiver may be an instance of it or of unknown
 * provenance (`receiverReaches`), and it — through a `const` alias, a conditional, a `??` — is
 * written through or handed on (`valueEscapes`): a member write, a define, a call argument, a
 * return, a store, an export. An array or object the module makes reaches no keyed collection's
 * prototype.
 */
function keyedOpens(member: ElementAccessExpression, watch: Watch): boolean {
  if (!receiverReaches(member.expression, watch.name)) return false;
  const at = outerOf(member);
  return sameNode(writtenBy(at.parent), at) || valueEscapes(at, new Set());
}

/**
 * Whether `receiver`, of a keyed read, may reach a prototype of `name`: a `name` instance, or one
 * of unknown provenance — not an array or an object the module makes, `new Object(…)` of nothing or
 * of a primitive the code writes; `new Object(value)` answers an object it is given, a collection
 * too.
 */
function receiverReaches(receiver: Expression, name: string): boolean {
  if (!COLLECTION_NAMES.has(name)) return true;
  const made = construction(receiver);
  if (made === undefined) return true;
  if (isArrayLiteralExpression(made) || isObjectLiteralExpression(made)) return false;
  if (!isNewExpression(made)) return true;
  const built = globalOf(unwrapped(made.expression));
  if (built === 'Array') return false;
  return built !== 'Object' || !freshObject(made);
}

/** The keywords that write a primitive: `true`, `false`, `null`. */
const PRIMITIVE_KEYWORDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.FalseKeyword,
  SyntaxKind.NullKeyword,
  SyntaxKind.TrueKeyword,
]);

/**
 * Whether `made`, `new Object(…)`, makes an object of its own: given nothing, or a primitive the
 * code writes — text, a number, `true`, `false`, `null` — which it wraps rather than answers.
 */
function freshObject(made: NewExpression): boolean {
  const [given] = made.arguments ?? [];
  if (given === undefined) return true;
  const at = unwrapped(given);
  if (isStringLiteral(at) || isNoSubstitutionTemplateLiteral(at) || isNumericLiteral(at))
    return true;
  return PRIMITIVE_KEYWORDS.has(at.kind);
}

/**
 * What `receiver` is made as, where the code shows it: a construction, an array or an object;
 * `undefined` of unknown provenance.
 */
function construction(receiver: Expression): Node | undefined {
  const at = unwrapped(receiver);
  if (!isIdentifier(at)) {
    return isNewExpression(at) || isArrayLiteralExpression(at) || isObjectLiteralExpression(at)
      ? at
      : undefined;
  }
  const held = constantInitializer(at);
  return held === undefined ? undefined : unwrapped(held);
}

/** The operators whose answer may be either operand as it is: `??`, `||`, `&&`. */
const PASSING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/**
 * Whether `read`, a read of a prototype-reaching member, may be written through or handed where
 * other code may change the prototype, there or through what a member of it holds (`valueUse`): it
 * stays only where every use is one this proves leaves the prototype as it is — a `const` alias of
 * it followed in turn (`aliasEscapes`), a call or construction of it itself, which runs with no
 * `this` of its own, a use that hands it nowhere (`quietUse`). Handed as an argument, or used in
 * any other way — a parameter's default, a pattern, a property, a return, an export — it may
 * escape.
 * `seen` holds the aliases one walk has followed.
 */
function valueEscapes(read: Node, seen: Set<Node>): boolean {
  const value = valueUse(read);
  if (value === undefined) return true;
  const { parent } = value;
  if (isVariableDeclaration(parent)) return aliasEscapes(parent, value, seen);
  if (isCallExpression(parent) || isNewExpression(parent))
    return !sameNode(parent.expression, value);
  return !quietUse(parent, value);
}

/**
 * Whether `parent` uses `value`, a prototype-reaching read, handing it nowhere: the slot a write
 * replaces it in, which hands on none of what it held; a statement of it alone, `typeof`, `void`, a
 * unary operator; an operator that only reads it — a comparison, arithmetic, `in`, the right side
 * of `instanceof`, a comma's first; a condition; a key it names; a substitution into text no tag
 * runs; JSX the renderer alone reads (`renderedOnly`). Not an assignment's value, which stores it;
 * not the left side of `instanceof`, which hands it to the right side's `[Symbol.hasInstance]`, a
 * hook code may give it.
 */
function quietUse(parent: Node, value: Node): boolean {
  const written = writtenBy(parent);
  if (written !== undefined) return sameNode(written, value);
  if (isExpressionStatement(parent) || isTypeOfExpression(parent) || isVoidExpression(parent))
    return true;
  if (isPrefixUnaryExpression(parent)) return true;
  if (isJsxExpression(parent)) return renderedOnly(parent);
  if (isBinaryExpression(parent))
    return (
      parent.operatorToken.kind !== SyntaxKind.InstanceOfKeyword || !sameNode(parent.left, value)
    );
  if (isConditionalExpression(parent)) return sameNode(parent.condition, value);
  if (isElementAccessExpression(parent)) return sameNode(parent.argumentExpression, value);
  if (isTemplateSpan(parent)) return !isTaggedTemplateExpression(parent.parent.parent);
  return testedBy(parent, value);
}

/**
 * Whether a JSX expression hands its value to the renderer alone, which turns it into text or an
 * attribute and writes nothing of it: a child of a fragment or of an element of the host's, or an
 * attribute of one but `ref`, which it writes `current` onto. A component's prop or child, a custom
 * element's among them, hands it to code the check does not read.
 */
function renderedOnly(expression: JsxExpression): boolean {
  const { parent } = expression;
  if (isJsxFragment(parent)) return true;
  if (isJsxElement(parent)) return hostTag(parent.openingElement.tagName);
  if (!isJsxAttribute(parent) || (isIdentifier(parent.name) && parent.name.text === 'ref'))
    return false;
  const element = parent.parent.parent;
  return (
    (isJsxOpeningElement(element) || isJsxSelfClosingElement(element)) && hostTag(element.tagName)
  );
}

/** Whether a JSX tag names an element of the host's: a lowercase name, no dash nor namespace. */
function hostTag(tag: JsxTagNameExpression): boolean {
  return isIdentifier(tag) && /^[a-z][\da-z]*$/u.test(tag.text);
}

/**
 * Whether `parent`, a statement, tests `value` as its condition: an `if`, a loop's, a `switch`, a
 * `case`.
 */
function testedBy(parent: Node, value: Node): boolean {
  if (isIfStatement(parent) || isWhileStatement(parent) || isDoStatement(parent))
    return sameNode(parent.expression, value);
  if (isSwitchStatement(parent) || isCaseClause(parent)) return sameNode(parent.expression, value);
  return isForStatement(parent) && sameNode(parent.condition, value);
}

/**
 * Where what `read` holds is used: past what answers it as it is (`passesThrough`), and past each
 * member read off it, which may itself reach a prototype — `C.prototype` off a constructor the key
 * named, `P.has` off that — up to the first node that uses it otherwise; `undefined` where a member
 * of it, at any depth, is written, defined or deleted, taken by an assignment pattern, or called,
 * which runs with it as `this` — `__defineGetter__` installs one there, by any key.
 */
function valueUse(read: Node): Node | undefined {
  let value = read;
  for (;;) {
    while (passesThrough(value.parent, value)) value = outerOf(value.parent);
    const { parent } = value;
    if (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) return value;
    if (parent.expression !== value) return value;
    const member = outerOf(parent);
    if (calledOn(member) || sameNode(writtenBy(member.parent), member) || assignedPattern(member))
      return undefined;
    value = member;
  }
}

/**
 * Whether `parent` answers `value` as it is: a branch of a conditional, an operand of `??`, `||` or
 * `&&`, the last of a comma, an `await`.
 */
function passesThrough(parent: Node, value: Node): boolean {
  if (isConditionalExpression(parent)) return parent.condition !== value;
  if (isAwaitExpression(parent)) return true;
  if (!isBinaryExpression(parent)) return false;
  const operator = parent.operatorToken.kind;
  if (operator === SyntaxKind.CommaToken) return parent.right === value;
  return PASSING.has(operator);
}

/**
 * Whether `declaration`, which `value` initializes, hands a prototype-reaching value where code may
 * change the prototype: a `const` of the module's own is followed through its reads
 * (`valueEscapes`), once in one walk — aliases that split and join again lead to it more than once,
 * and what a first visit finds a later one would; one a pattern takes apart, a `let`, or an export
 * escapes.
 */
function aliasEscapes(declaration: VariableDeclaration, value: Node, seen: Set<Node>): boolean {
  const { name } = declaration;
  if (!sameNode(declaration.initializer, value) || !isIdentifier(name)) return true;
  if (constantInitializer(name) === undefined || exportedDeclaration(declaration)) return true;
  if (seen.has(declaration)) return false;
  seen.add(declaration);
  const scope = name.getSourceFile();
  return referencesOf({ name, declaration, scope }).some((use) => valueEscapes(outerOf(use), seen));
}

/** Whether `declaration`'s statement marks it exported, which code out of sight may read. */
function exportedDeclaration(declaration: VariableDeclaration): boolean {
  const statement = declaration.parent.parent;
  return (
    isVariableStatement(statement) &&
    statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true
  );
}

/**
 * Whether `at`, a read of a constructor or a namespace of the language's, changes nothing it gives
 * its instances: a construction with it, a `class` that extends it — whose `super` the class's own
 * scan reads (`subclassOpens`) — a test or a type by it, a static member read off it by name —
 * `Reflect.get` called there, whose keys a scan reads (`reflectOpens`), and nowhere else — a member
 * of its prototype read off that by name, neither written — a plain assignment or an assignment
 * pattern's target — nor called on the prototype, which a call of it may change —
 * `Object.prototype.__defineSetter__(…)`.
 */
function closedRead(at: Node): boolean {
  const outer = outerOf(at);
  const { parent } = outer;
  if (isNewExpression(parent) && parent.expression === outer) return true;
  if (isExpressionWithTypeArguments(parent) && parent.expression === outer) return true;
  if (isTypeOfExpression(parent)) return true;
  if (isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.InstanceOfKeyword)
    return parent.right === outer;
  if (!isPropertyAccessExpression(parent) || parent.expression !== outer) return false;
  // `Reflect.get` handed on or held may read `__proto__` by a key no scan here follows.
  if (reflectiveRead(parent)) return calledOn(outerOf(parent));
  if (parent.name.text !== 'prototype') return true;
  const prototype = outerOf(parent);
  const member = prototype.parent;
  if (!isPropertyAccessExpression(member) || member.expression !== prototype) return false;
  if (PROTOTYPE_MEMBERS.has(member.name.text)) return false;
  const read = outerOf(member);
  return !calledOn(read) && !sameNode(writtenBy(read.parent), read) && !assignedPattern(read);
}

/** Whether `callee`, read off what it is a member of, is called on that: a call of it, or a tag. */
function calledOn(callee: Node): boolean {
  const { parent } = callee;
  if (isCallExpression(parent)) return parent.expression === callee;
  return isTaggedTemplateExpression(parent) && parent.tag === callee;
}

/**
 * Whether a class may change what `watch.name` gives its instances through its base, by an
 * allow-list: a base the compile cannot prove the module's own (`localBase`) — `watch.name`,
 * `Object` or `Reflect`, or a value of unknown provenance, not another global, whose prototype
 * holds nothing of `watch.name`'s — that its own code reaches by `super` other than as a scan of it
 * proves quiet (`superReachesBase`). `Object.getPrototypeOf(C)` and `C.__proto__` open by their
 * names already.
 */
function subclassOpens(node: ClassDeclaration | ClassExpression, watch: Watch): boolean {
  const extended = node.heritageClauses?.find((each) => each.token === SyntaxKind.ExtendsKeyword);
  const [type] = extended?.types ?? [];
  const base =
    type !== undefined && isExpressionWithTypeArguments(type) ? type.expression : undefined;
  if (base === undefined || localBase(base)) return false;
  const global = baseGlobal(base);
  if (global !== undefined && global !== watch.name && !PROTOTYPE_NAMESPACES.has(global))
    return false;
  return superReachesBase(node, PROTOTYPE_TEXT);
}

/**
 * Whether a base is a class of the module's own, whose prototype is an object of its own, which
 * `super.prototype` reaches instead of a native's: one written there, a `const` holding one, or a
 * class declaration nothing assigns again.
 */
function localBase(base: Expression): boolean {
  const at = unwrapped(base);
  if (isClassExpression(at)) return true;
  if (!isIdentifier(at)) return false;
  const held = constantInitializer(at);
  if (held !== undefined) return isClassExpression(unwrapped(held));
  const own = declaringOf(at)?.own;
  return own !== undefined && isClassDeclaration(own) && assignedTo(own).length === 0;
}

/** The global a base reads by its name, bare or off the global object (`globalObjectRead`). */
function baseGlobal(base: Expression): string | undefined {
  const at = unwrapped(base);
  if (isIdentifier(at)) return globalOf(at);
  if (!isPropertyAccessExpression(at) && !isElementAccessExpression(at)) return undefined;
  return globalObjectRead(at.expression) ? frameMemberName(at) : undefined;
}
