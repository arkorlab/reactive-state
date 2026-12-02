import {
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isAssignmentOperator,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionStatement,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
  isYieldExpression,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type PropertyAccessExpression,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { globalPathOf, isErased, patternKey, useOf } from './code-globals.ts';
import { constantKey, frameMemberName } from './framed-bindings.ts';
import { possibleKey } from './framed-mutator-keys.ts';
import { answersOf } from './kept-code.ts';
import { readsThis } from './native-prototype-defines.ts';
import { lendsAny, readOnlyUse } from './native-prototype-lent-uses.ts';
import { readsBinding } from './scope.ts';
import { isScript } from './typescript.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';

/**
 * What an application's modules lend every value of a kind through a native prototype: a member
 * they write there by a name the compile reads — `Object.prototype.inner = name`, a define of one
 * (`Object.defineProperty`, `Object.defineProperties`, `Reflect.defineProperty`), `Reflect.set`,
 * or `Object.assign` of an object written there — which a value that holds no own member of the
 * name answers when it is read of it: every object, `Object.prototype`'s; every array,
 * `Array.prototype`'s besides. A prototype reached otherwise than by a global's name — `__proto__`,
 * `Object.getPrototypeOf`, a `prototype` read off what is no global nor a class or a function the
 * module declares — lends to every kind (`ANY`). A write the compile cannot read — by a name it
 * cannot read, a setter, a getter that reads `this`, a value a pattern or a loop takes, a prototype
 * handed on, run as `this`, converted or asked of an instance — lends what it cannot tell, and the
 * application fails closed (`rememberPrototypeLending` names the module).
 */

/** The prototype of every kind of value, which a reach the compile cannot name may be. */
const ANY = '*';

/** What spells an array index, or its length, which an array holds of its own. */
export const ARRAY_OWN = {
  test: (name: string): boolean => name === 'length' || possibleKey(name, undefined),
};

/** The prototypes of primitives, whose `then` no promise asks: a primitive settles as it is. */
const PRIMITIVE_PROTOTYPES: ReadonlySet<string> = new Set([
  'BigInt.prototype',
  'Boolean.prototype',
  'Number.prototype',
  'String.prototype',
  'Symbol.prototype',
]);

/**
 * How many lent values the walks resolve one beneath another, through any entry — a member a value
 * inherits (`heldByLent`), an import the compile cannot follow (`lentToUnfollowed`), a render's
 * read (`lentReadHolders`) — past which a lent value is the module that writes it, whole.
 */
const LENT_CHAIN = 16;

/**
 * How many lent values the walks resolve beneath one they resolve outermost, past which each is the
 * module that writes it, whole: several lendings of one name may each reach the others again.
 */
const LENT_WORK = 64;

/**
 * How many lent values the walks resolve now, one beneath another, how many they resolved beneath
 * the outermost of them, and which they resolve now (`withinLending`).
 */
const LENDING = { depth: 0, spent: 0, active: new Set<Node>() };

/** How many constants a read is followed through to the prototype they hold. */
const HELD_DEPTH = 8;

/** The natives that answer what a value inherits. */
const READERS: ReadonlySet<string> = new Set(['Object.getPrototypeOf', 'Reflect.getPrototypeOf']);

/** The natives that define or set a member on what they are given first, as read here. */
const DEFINERS: ReadonlySet<string> = new Set([
  'Object.assign',
  'Object.defineProperties',
  'Object.defineProperty',
  'Reflect.defineProperty',
  'Reflect.set',
]);

/** The fields of a descriptor that lend nothing of their own. */
const FLAGS: ReadonlySet<string> = new Set(['configurable', 'enumerable', 'writable']);

/** The objects whose members are the globals. */
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['global', 'globalThis', 'self', 'window']);

/** The assignments that store the value they are given: `=` and the logical ones. */
const STORING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** The operators that compare what they are given as it is. */
const STRICT: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** The operators that compare loosely, which convert an object compared with a primitive. */
const LOOSE: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
]);

/** What holds a target an assignment or a loop takes a value into: a pattern's parts. */
export const TARGET_HOLDERS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrayLiteralExpression,
  SyntaxKind.ObjectLiteralExpression,
  SyntaxKind.PropertyAssignment,
  SyntaxKind.ShorthandPropertyAssignment,
  SyntaxKind.SpreadAssignment,
  SyntaxKind.SpreadElement,
]);

/** Of each prototype, the values written there of each name: an expression, or a method. */
type Lent = Map<string, Map<string, Node[]>>;

/**
 * What a module's code lends, whether it may write a prototype's member it cannot read, and which
 * names it asks the lent members of by a use that writes none (`readOnlyUse`): each, or every one.
 */
interface Scan {
  readonly lent: Lent;
  unread: boolean;
  readonly asked: Set<string>;
  askedEvery: boolean;
}

/** What the application of each module lends, and the first module that lends unread. */
interface Lending {
  readonly lent: Lent;
  readonly unread: string | undefined;
}

/** What each module's code lends, read once. */
const SCANS = new WeakMap<SourceFile, Scan>();

/** What each module's application lends. */
const APPLICATIONS = new WeakMap<SourceFile, Lending>();

/**
 * Records, for each module of the application whose modules `files` are, what they lend through
 * native prototypes, a module two applications share keeping what either lends; and answers the
 * first that may write a native prototype's member the compile cannot read, where one does.
 */
export function rememberPrototypeLending(
  files: Iterable<string>,
  parse: (file: string) => SourceFile,
): string | undefined {
  const lent: Lent = new Map();
  let unread: string | undefined;
  const sources: SourceFile[] = [];
  const scans: (readonly [string, Scan])[] = [];
  for (const file of files) {
    if (!isScript(file)) continue;
    const source = parse(file);
    sources.push(source);
    const scan = scanned(source);
    scans.push([file, scan]);
    if (scan.unread) unread ??= file;
    joinLent(lent, scan.lent);
  }
  // A module that answers a member of a prototype by a name another lends is a read it cannot follow.
  for (const [file, scan] of scans) {
    if (lendsAny({ names: scan.asked, every: scan.askedEvery }, lent)) unread ??= file;
  }
  for (const source of sources) {
    const known = APPLICATIONS.get(source);
    const joined: Lent = new Map();
    joinLent(joined, lent);
    if (known !== undefined) joinLent(joined, known.lent);
    APPLICATIONS.set(source, { lent: joined, unread: known?.unread ?? unread });
  }
  return unread;
}

/**
 * What `resolve` answers of the lent value `value`, resolved beneath those the walks resolve now,
 * through any entry; where `value` is among them already, or past `LENT_CHAIN` of them, or
 * `LENT_WORK` beneath the outermost — whatever key path a walk carries — what `fallback` answers
 * instead: the module that writes the value, whole, never none. A lent value whose resolution
 * reaches it again by a path that grows each time — `Object.prototype.settings =
 * o.settings.nested`, read off a formal `o` — ends so at once, and several such lendings of one
 * name, which would reach one another in every order, end within the budgets.
 */
export function withinLending<T>(value: Node, resolve: () => T, fallback: () => T): T {
  if (LENDING.depth === 0) LENDING.spent = 0;
  if (LENDING.active.has(value) || LENDING.depth >= LENT_CHAIN || LENDING.spent >= LENT_WORK)
    return fallback();
  LENDING.spent += 1;
  LENDING.depth += 1;
  LENDING.active.add(value);
  try {
    return resolve();
  } finally {
    LENDING.active.delete(value);
    LENDING.depth -= 1;
  }
}

/** Adds what `from` lends to `into`. */
function joinLent(into: Lent, from: Lent): void {
  for (const [prototype, names] of from) {
    const held = into.get(prototype) ?? new Map<string, Node[]>();
    for (const [name, values] of names) {
      const joined = new Set(held.get(name));
      for (const value of values) joined.add(value);
      held.set(name, [...joined]);
    }
    into.set(prototype, held);
  }
}

/**
 * The values the application of `point` lends of `name` through any of `prototypes` — of every
 * prototype, where they are none, for a value that may be of any kind — or through a prototype it
 * cannot name; of every name, where `name` is none.
 */
export function lentValues(
  point: Node,
  prototypes: readonly string[] | undefined,
  name: string | undefined,
): readonly Node[] {
  const lent = APPLICATIONS.get(point.getSourceFile())?.lent;
  if (lent === undefined) return [];
  const found: Node[] = [];
  const lenders = prototypes === undefined ? [...lent.keys()] : [...prototypes, ANY];
  for (const prototype of lenders) {
    const names = lent.get(prototype);
    if (names === undefined) continue;
    if (name === undefined) {
      for (const values of names.values()) found.push(...values);
    } else {
      found.push(...(names.get(name) ?? []));
    }
  }
  return found;
}

/**
 * The `then` the application of `point` lends through the prototype of any object, which a promise
 * asks of an object it settles with — an `await`, an async function's answer, React's of a child
 * alike — but through a primitive's (`PRIMITIVE_PROTOTYPES`).
 */
export function lentThens(point: Node): readonly Node[] {
  const lent = APPLICATIONS.get(point.getSourceFile())?.lent;
  if (lent === undefined) return [];
  const found: Node[] = [];
  for (const [prototype, names] of lent) {
    if (!PRIMITIVE_PROTOTYPES.has(prototype)) found.push(...(names.get('then') ?? []));
  }
  return found;
}

/**
 * What a module's code lends through native prototypes (`Scan`), read once — none of its code of
 * the browser alone (`browserOnlyIn`), which no server render runs.
 */
function scanned(source: SourceFile): Scan {
  const known = SCANS.get(source);
  if (known !== undefined) return known;
  const scan: Scan = { lent: new Map(), unread: false, asked: new Set(), askedEvery: false };
  const browserOnly = browserOnlyIn(source);
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isErased(node) || browserOnly(node)) continue;
    const prototype = prototypeReached(node);
    if (prototype !== undefined) judged(node, prototype, scan);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  SCANS.set(source, scan);
  return scan;
}

/**
 * The prototype `node` reads, where it reads one a value may inherit: a global's, by its name —
 * `Array.prototype`, off the global object or a constant that holds it alike — or any (`ANY`), of
 * `__proto__`, of what `Object.getPrototypeOf` answers, of a `prototype` read off what is no global
 * nor a class or a function the module declares, or a constant that holds one of these whole.
 */
function prototypeReached(node: Node, depth = 0): string | undefined {
  if (isCallExpression(node))
    return READERS.has(globalPath(unwrapped(node.expression))?.join('.') ?? '') ? ANY : undefined;
  // A name a property or a key goes by, `labels.proto`, `{ proto: 1 }`, reads no constant of its name.
  if (isIdentifier(node)) {
    return depth < HELD_DEPTH && readsBinding(node) ? heldPrototype(node, depth + 1) : undefined;
  }
  const key = frameMemberName(node) ?? patternKey(node);
  if (key === '__proto__') return ANY;
  if (key !== 'prototype') return undefined;
  if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) return ANY;
  const path = globalPath(node);
  if (path !== undefined) return path.length === 2 ? `${path[0] ?? ''}.prototype` : ANY;
  return declaredCallable(node.expression) ? undefined : ANY;
}

/**
 * The prototype a constant holds whole where `name` reads one, never assigned nor exported,
 * which is judged where it is read (`judged`).
 */
function heldPrototype(name: Identifier, depth: number): string | undefined {
  const variable = declaringOf(name)?.variable;
  if (
    variable === undefined ||
    !isVariableDeclaration(variable) ||
    name.parent === variable ||
    variable.initializer === undefined ||
    !wholeConstant(variable)
  )
    return undefined;
  return prototypeReached(unwrapped(variable.initializer), depth);
}

/** Whether `variable` names its value alone, is never assigned and no export hands it on. */
function wholeConstant(variable: Node): boolean {
  if (!isVariableDeclaration(variable) || !isIdentifier(variable.name)) return false;
  if (assignedTo(variable).length > 0) return false;
  const statement = variable.parent.parent;
  return (
    !isVariableStatement(statement) ||
    statement.modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) !== true
  );
}

/**
 * Whether `value` reads a class or a function the module declares, or an object it writes that holds
 * a `prototype` field of its own — which no native is.
 */
function declaredCallable(value: Expression): boolean {
  const name = unwrapped(value);
  if (!isIdentifier(name)) return false;
  const declared = declaringOf(name);
  const own = declared?.own;
  if (own !== undefined) return isFunctionDeclaration(own) || isClassDeclaration(own);
  const variable = declared?.variable;
  if (variable === undefined || !isVariableDeclaration(variable) || !wholeConstant(variable))
    return false;
  const initializer =
    variable.initializer === undefined ? undefined : unwrapped(variable.initializer);
  return (
    initializer !== undefined &&
    (isClassExpression(initializer) ||
      isFunctionExpression(initializer) ||
      isArrowFunction(initializer) ||
      ownsPrototype(initializer))
  );
}

/** Whether `value` is an object written there that holds a `prototype` field of its own. */
function ownsPrototype(value: Expression): boolean {
  return (
    isObjectLiteralExpression(value) &&
    value.properties.some(
      (property) => !isSpreadAssignment(property) && memberName(property.name) === 'prototype',
    )
  );
}

/**
 * Keeps in `scan` what a read of `prototype` at `node` lends, or that it may lend what the compile
 * cannot read: a member of it written or read; a define of it; a constant that holds it whole,
 * judged where it is read; a comparison that converts nothing; a read it discards; a use that
 * writes none of it (`readOnlyUse`) — each else handed on.
 */
function judged(node: Node, prototype: string, scan: Scan): void {
  const { at, parent } = useOf(node);
  if (compared(parent, at) || heldWhole(parent, at) || discarded(parent)) return;
  const asks = readOnlyUse(parent, at);
  if (asks !== undefined) {
    if (asks.every) scan.askedEvery = true;
    for (const name of asks.names) scan.asked.add(name);
    return;
  }
  if (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
  ) {
    memberJudged(parent, prototype, scan);
    return;
  }
  const first: Node | undefined = isCallExpression(parent) ? parent.arguments[0] : undefined;
  if (first === at && isCallExpression(parent) && defined(parent, prototype, scan)) return;
  scan.unread = true;
}

/** Whether what `parent` stands in discards it: `void`, a statement of it alone. */
function discarded(parent: Node): boolean {
  return isVoidExpression(parent) || isExpressionStatement(parent);
}

/** Whether `at` is what a constant holds whole, which is judged where it is read. */
function heldWhole(parent: Node, at: Node): boolean {
  if (!isVariableDeclaration(parent)) return false;
  const initializer: Node | undefined = parent.initializer;
  return initializer === at && wholeConstant(parent);
}

/**
 * Keeps in `scan` what a member read off `prototype` lends: the value a plain or a logical
 * assignment stores there by a name the compile reads; nothing of a read, a count, a compound
 * assignment or a delete, whose value is no object written there; and that it may lend what the
 * compile cannot read of another write, or of a method it runs on the prototype.
 */
function memberJudged(
  member: PropertyAccessExpression | ElementAccessExpression,
  prototype: string,
  scan: Scan,
): void {
  const name = frameMemberName(member);
  const stored = storedValue(member);
  if (stored === undefined) {
    if (calledOn(member)) scan.unread = true;
    return;
  }
  if (stored.derived === true) return;
  if (name === undefined || name === '__proto__' || stored.value === undefined) scan.unread = true;
  else lend(scan, prototype, name, stored.value);
}

/**
 * What a write stores: the value of a plain or a logical assignment, none known of a pattern's or a
 * loop's (`value` left out); or what it derives of the value there (`derived`), of a count, a
 * compound assignment or a delete, which is no object written there.
 */
interface Stored {
  readonly value?: Expression;
  readonly derived?: true;
}

/** What a write of `member` stores (`Stored`); nothing where it is not written. */
function storedValue(member: Node): Stored | undefined {
  let { at, parent } = useOf(member);
  let pattern = false;
  while (TARGET_HOLDERS.has(parent.kind)) {
    pattern = true;
    ({ at, parent } = useOf(parent));
  }
  if (isBinaryExpression(parent) && parent.left === at) {
    const kind = parent.operatorToken.kind;
    if (!isAssignmentOperator(kind)) return undefined;
    if (pattern) return {};
    return STORING.has(kind) ? { value: parent.right } : { derived: true };
  }
  if (isForOfStatement(parent) || isForInStatement(parent)) {
    const initializer: Node = parent.initializer;
    return initializer === at ? {} : undefined;
  }
  return pattern ? undefined : otherWrite(parent);
}

/** What a count or a delete stores (`Stored`); nothing of another use. */
function otherWrite(parent: Node): Stored | undefined {
  const counted =
    (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) &&
    (parent.operator === SyntaxKind.PlusPlusToken ||
      parent.operator === SyntaxKind.MinusMinusToken);
  return counted || isDeleteExpression(parent) ? { derived: true } : undefined;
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
 * Whether `at` is compared or tested so that nothing runs on it: by `===` or `!==`, by `typeof`, by
 * `==` or `!=` with `null` or `undefined`, or asked of a key (`in`).
 */
function compared(parent: Node, at: Node): boolean {
  if (isTypeOfExpression(parent)) return true;
  if (!isBinaryExpression(parent)) return false;
  const kind = parent.operatorToken.kind;
  if (STRICT.has(kind)) return true;
  if (LOOSE.has(kind)) return nullish(parent.left === at ? parent.right : parent.left);
  return kind === SyntaxKind.InKeyword && parent.right === at;
}

/** Whether `value` is `null` or `undefined`, which loose equality answers without converting. */
function nullish(value: Expression): boolean {
  const operand = unwrapped(value);
  return (
    operand.kind === SyntaxKind.NullKeyword || globalPathOf(operand)?.join('.') === 'undefined'
  );
}

/**
 * Whether `call`, of a native that defines or sets members on what it is given first, lends what
 * the compile reads of `prototype` (each kept in `scan`), all of it.
 */
function defined(call: CallExpression, prototype: string, scan: Scan): boolean {
  const native = globalPath(unwrapped(call.expression))?.join('.');
  if (native === undefined || !DEFINERS.has(native)) return false;
  if (call.arguments.some((each) => isSpreadElement(each))) return false;
  const [, key, value, receiver] = call.arguments;
  if (native === 'Object.assign') return assignedFrom(call.arguments.slice(1), prototype, scan);
  if (native === 'Object.defineProperties') {
    const object = key === undefined ? undefined : unwrapped(key);
    return (
      object !== undefined &&
      isObjectLiteralExpression(object) &&
      described(object, prototype, scan)
    );
  }
  const name = key === undefined ? undefined : constantKey(key);
  if (name === undefined || value === undefined) return false;
  if (native === 'Reflect.set') {
    if (receiver !== undefined) return false;
    lend(scan, prototype, name, value);
    return true;
  }
  const values = descriptorValues(unwrapped(value));
  if (values === undefined) return false;
  for (const each of values) lend(scan, prototype, name, each);
  return true;
}

/** Whether every field of `object`, of `Object.defineProperties`, is a descriptor read here. */
function described(object: ObjectLiteralExpression, prototype: string, scan: Scan): boolean {
  for (const property of object.properties) {
    const name = fieldName(property);
    if (name === undefined || !isPropertyAssignment(property)) return false;
    const values = descriptorValues(unwrapped(property.initializer));
    if (values === undefined) return false;
    for (const each of values) lend(scan, prototype, name, each);
  }
  return true;
}

/**
 * What a descriptor written there lends: its `value`, and what its getter answers; none where it
 * is not written there, has a setter, a getter that reads `this`, or a field the compile cannot
 * read.
 */
function descriptorValues(descriptor: Expression): readonly Node[] | undefined {
  if (!isObjectLiteralExpression(descriptor)) return undefined;
  const values: Node[] = [];
  for (const property of descriptor.properties) {
    const field = fieldName(property);
    if (field === undefined || field === 'set') return undefined;
    if (FLAGS.has(field)) continue;
    const given = field === 'get' ? gotten(property) : fieldValue(property);
    if (given === undefined || (field !== 'get' && field !== 'value')) return undefined;
    values.push(...given);
  }
  return values;
}

/** The name a field of an object written there is written by; none of a spread or a key unread. */
function fieldName(property: ObjectLiteralElementLike): string | undefined {
  return isSpreadAssignment(property) ? undefined : memberName(property.name);
}

/** What a field written there holds: its value, or the method it is. */
function fieldValue(property: ObjectLiteralElementLike): readonly Node[] | undefined {
  if (isPropertyAssignment(property)) return [property.initializer];
  if (isShorthandPropertyAssignment(property)) return [property.name];
  if (isMethodDeclaration(property)) return [property];
  return isGetAccessorDeclaration(property) ? gotten(property) : undefined;
}

/**
 * What a getter answers — an accessor's, or the function a `get` field holds — where it reads no
 * `this`, which would be the object read of it; none else.
 */
function gotten(property: ObjectLiteralElementLike): readonly Expression[] | undefined {
  let getter: Node | undefined;
  if (isGetAccessorDeclaration(property) || isMethodDeclaration(property)) getter = property;
  else if (isPropertyAssignment(property)) {
    const value = unwrapped(property.initializer);
    if (isFunctionExpression(value) || isArrowFunction(value)) getter = value;
  }
  if (getter === undefined || readsThis(getter)) return undefined;
  return answersOf(getter);
}

/**
 * Whether every source `Object.assign` copies onto `prototype` is an object written there whose
 * fields the compile reads, each kept in `scan`: what a getter answers, which the copy reads.
 */
function assignedFrom(sources: readonly Expression[], prototype: string, scan: Scan): boolean {
  for (const source of sources) {
    const object = unwrapped(source);
    if (!isObjectLiteralExpression(object)) return false;
    for (const property of object.properties) {
      const name = fieldName(property);
      const values = fieldValue(property);
      if (name === undefined || values === undefined) return false;
      for (const each of values) lend(scan, prototype, name, each);
    }
  }
  return true;
}

/**
 * Keeps in `scan` that `prototype` lends `value` of `name`; that it lends what the compile cannot
 * read, of a value whose code no call of it would read (`opaqueLent`).
 */
function lend(scan: Scan, prototype: string, name: string, value: Node): void {
  if (opaqueLent(value)) {
    scan.unread = true;
    return;
  }
  const names = scan.lent.get(prototype) ?? new Map<string, Node[]>();
  names.set(name, [...(names.get(name) ?? []), value]);
  scan.lent.set(prototype, names);
}

/**
 * Whether a lent value is one whose code a call of it reads not: a call's or a construction's
 * answer, an awaited or a yielded one. A formal's is read as a formal is, where it is read.
 */
function opaqueLent(value: Node): boolean {
  if (!isExpression(value)) return false;
  const at = unwrapped(value);
  return (
    isCallExpression(at) ||
    isNewExpression(at) ||
    isAwaitExpression(at) ||
    isYieldExpression(at) ||
    isTaggedTemplateExpression(at)
  );
}

/**
 * The names a read of a global goes by, as `globalPathOf` gives them, each key read as the compile
 * reads one (`frameMemberName`) — off the global object, or off a constant that holds it whole,
 * alike: `root.Object.prototype` of `const root = globalThis` is `Object.prototype`.
 */
function globalPath(node: Node): readonly string[] | undefined {
  const names: string[] = [];
  let each = node;
  while (isPropertyAccessExpression(each) || isElementAccessExpression(each)) {
    const key = frameMemberName(each);
    if (key === undefined) return undefined;
    names.unshift(key);
    each = unwrapped(each.expression);
  }
  const root = isIdentifier(each) ? globalRoot(each) : undefined;
  if (root === undefined) return undefined;
  const path = [root, ...names];
  while (path.length > 1 && GLOBAL_OBJECTS.has(path[0] ?? '')) path.shift();
  return path;
}

/** The global `name` reads, or the global object, where it is a constant that holds it whole. */
function globalRoot(name: Identifier): string | undefined {
  const global = globalPathOf(name)?.[0];
  if (global !== undefined) return global;
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isVariableDeclaration(variable) || !wholeConstant(variable))
    return undefined;
  const initializer =
    variable.initializer === undefined ? undefined : unwrapped(variable.initializer);
  const path = initializer === undefined ? undefined : globalPathOf(initializer)?.join('.');
  return path !== undefined && GLOBAL_OBJECTS.has(path) ? 'globalThis' : undefined;
}
