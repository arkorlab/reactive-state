import {
  type BindingElement,
  type CallExpression,
  type Expression,
  type NewExpression,
  type Node,
  type SourceFile,
  type VariableDeclaration,
  SyntaxKind,
  isAssignmentOperator,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isDeleteExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isSpreadAssignment,
  isTypeOfExpression,
  isVariableDeclaration,
  isVoidExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { KEY_READERS, globalPathOf, isErased, patternKey, useOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { definedHandedOn, numericName, type PrototypeScan } from './native-prototype-defines.ts';
import {
  CALLERS,
  GLOBAL_OBJECTS,
  INHERITED,
  REACHING_READS,
  answersInherited,
  argumentAt,
  calledOn,
  globalPath,
  lookupReaches,
  readerMemberSafe,
  readsReachingKey,
  safeStaticThisArg,
  symbolKey,
  trimmedGlobalPath,
  unassignedPatternElement,
  unexportedConstant,
  variableExported,
} from './native-prototype-write-calls.ts';
import { readsBinding } from './scope.ts';
import { isScript } from './typescript.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';

/**
 * Whether what an array or an object inherits may hold a number's key, as an application's modules
 * show it — a write by a key the compile cannot read, or a number's key read past an array's own
 * elements, may then select it (`native-element-sources.ts`): a module writes or defines such a
 * key on `Array.prototype` or `Object.prototype`, or reaches them otherwise — by `__proto__` or a
 * legacy accessor lookup of `__proto__`, by what a native that answers what a value inherits
 * answers, used as a prototype may change by (`answersInherited`), by a native that reads a
 * reaching or unread key, by a `prototype` or a `constructor` read off what it cannot name, by the
 * constructors or the global object handed on, by code made of text, or by changing `Symbol` — and
 * the names a module writes on any prototype, which an element that lacks one inherits.
 */

/**
 * What a read stands for, as `handedOn` judges its use: `inherited` is the prototype of a global or
 * source class no array literal inherits from, whose named fields an element of another kind may
 * still inherit; `maker` is what made a value, `value.constructor`, which may be `Function`.
 */
type Reference =
  | 'code'
  | 'constructor'
  | 'global'
  | 'inherited'
  | 'maker'
  | 'prototype'
  | 'reader'
  | 'symbol';

/** What a reference may be called as where it stands for none of code, a maker or a prototype. */
const CALLED: ReadonlySet<Reference> = new Set(['constructor', 'reader', 'symbol']);

/**
 * What a module's code does to what values inherit: whether it may write a prototype's number key
 * or reach a prototype (`reaches`), and the names it writes on a prototype — none where it may
 * write one it cannot read.
 */
type Scan = PrototypeScan;

/** How many constants a read is followed through to the prototype they hold. */
const HELD_DEPTH = 8;

/** Prototype references whose constant bindings and native defines are judged at each use. */
const PROTOTYPE_REFERENCES: ReadonlySet<Reference> = new Set(['inherited', 'prototype']);

/** The prototypes an array's missing slot is read off, by the names a global's read goes by. */
const PROTOTYPES: ReadonlySet<string> = new Set(['Array.prototype', 'Object.prototype']);

/** The constructors whose `prototype` those are. */
const CONSTRUCTORS: ReadonlySet<string> = new Set(['Array', 'Object']);

/** What makes code of the text it is given. */
const CODE: ReadonlySet<string> = new Set(['eval', 'Function']);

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

/** Whether each module's application may write a number's key on what arrays inherit. */
const WRITTEN = new WeakMap<SourceFile, boolean>();

/** The names each module's application writes on a prototype; none where one it cannot read. */
const NAMES = new WeakMap<SourceFile, ReadonlySet<string> | undefined>();

/** What each module's code does to what values inherit, read once. */
const SCANS = new WeakMap<SourceFile, Scan>();

/**
 * Records, for each module of the application whose modules `files` are, whether any may write a
 * number's key on what arrays inherit, and the names they write on any prototype; a module two
 * applications share keeps the answer of either that may.
 */
export function rememberPrototypeWrites(
  files: Iterable<string>,
  parse: (file: string) => SourceFile,
): void {
  const sources = [...files].filter((file) => isScript(file)).map((file) => parse(file));
  const scans = sources.map((source) => scanned(source));
  let names: ReadonlySet<string> | undefined = new Set();
  for (const scan of scans) names = joinedNames(names, scan.names);
  const written = scans.some((scan) => scan.reaches);
  for (const source of sources) {
    WRITTEN.set(source, written || WRITTEN.get(source) === true);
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
 * The names a module of the application of `source` writes on a prototype, which an element that
 * lacks the name inherits (`rememberPrototypeWrites`); none where one may write a name it cannot
 * read, or of a module no application recorded.
 */
export function prototypeWrittenNames(source: SourceFile): ReadonlySet<string> | undefined {
  return NAMES.get(source);
}

/**
 * Whether the application of `source` may write a number's key on what arrays inherit, or reach
 * it otherwise (`rememberPrototypeWrites`); so of a module no application recorded.
 */
export function prototypeSlotsWritten(source: SourceFile): boolean {
  return WRITTEN.get(source) !== false;
}

/** What a module's code does to what values inherit (`Scan`), read once. */
function scanned(source: SourceFile): Scan {
  const known = SCANS.get(source);
  if (known !== undefined) return known;
  const scan: Scan = { reaches: false, names: new Set() };
  const browserOnly = browserOnlyIn(source);
  const pending: Node[] = [source];
  // Each node is read, past the first that reaches, for the names written on a prototype.
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isErased(node) || browserOnly(node)) continue;
    if (reaches(node, scan)) scan.reaches = true;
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
  // A name a property or a key goes by, `labels.proto`, `{ root: 1 }`, reads no constant of its name.
  if (isIdentifier(node) && !readsBinding(node)) return false;
  const key = frameMemberName(node) ?? patternKey(node);
  if (key === '__proto__' || lookupReaches(node, key) || readsReachingKey(node)) return true;
  if (answersInherited(node)) return handedOn(node, 'prototype', scan);
  const path = globalPath(node);
  const reference =
    path === undefined ? (localReference(node, key) ?? heldReference(node)) : globalReference(path);
  return reference !== undefined && handedOn(node, reference, scan, path);
}

/**
 * The prototype reference a constant never assigned nor exported holds whole where `node` reads it,
 * followed up to `HELD_DEPTH` hops and judged at each read (`handedOn`).
 */
function heldReference(node: Node, depth = 0): Reference | undefined {
  if (!isIdentifier(node) || depth >= HELD_DEPTH) return undefined;
  const variable = declaringOf(node)?.variable;
  if (
    variable === undefined ||
    !isVariableDeclaration(variable) ||
    node.parent === variable ||
    variable.initializer === undefined ||
    !unexportedConstant(variable)
  ) {
    return undefined;
  }
  return initializerReference(unwrapped(variable.initializer), depth + 1);
}

/** The prototype reference an initializer expression stands for (`'prototype'` or `'inherited'`). */
function initializerReference(node: Node, depth: number): Reference | undefined {
  if (answersInherited(node)) return 'prototype';
  const path = globalPath(node);
  if (path !== undefined) {
    const found = globalReference(path);
    return found !== undefined && PROTOTYPE_REFERENCES.has(found) ? found : undefined;
  }
  const local = localReference(node, frameMemberName(node) ?? patternKey(node));
  if (local !== undefined && PROTOTYPE_REFERENCES.has(local)) return local;
  return heldReference(node, depth);
}

/** What a global's read stands for: a prototype, a constructor, the global object, a reader. */
function globalReference(path: readonly string[]): Reference | undefined {
  const text = path.join('.');
  if (text === 'Symbol') return 'symbol';
  if (PROTOTYPES.has(text)) return 'prototype';
  if (CONSTRUCTORS.has(text)) return 'constructor';
  if (path.at(-1) === 'constructor') return 'maker';
  if (GLOBAL_OBJECTS.has(text)) return 'global';
  if (CODE.has(text)) return 'code';
  if (INHERITED.has(text) || KEY_READERS.has(text)) return 'reader';
  if (path.at(-1) !== 'prototype') return undefined;
  // `Map.prototype` is no array's; `Array.prototype.constructor.prototype` is.
  return path.length > 2 ? 'prototype' : 'inherited';
}

/**
 * What a read of no global (`globalPath`) stands for: a `prototype` or a `constructor` read off
 * what the compile cannot name, keeping a source class's or function's own `prototype` as
 * `'inherited'`.
 */
function localReference(node: Node, key: string | undefined): Reference | undefined {
  if (key === 'constructor') return 'maker';
  if (key !== 'prototype') return undefined;
  return ownDeclarationPrototype(node) ? 'inherited' : 'prototype';
}

/** Whether `node` reads `.prototype` off an unassigned class or function declared in source. */
function ownDeclarationPrototype(node: Node): boolean {
  if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) return false;
  const target = unwrapped(node.expression);
  if (!isIdentifier(target)) return false;
  const own = declaringOf(target)?.own;
  return (
    own !== undefined &&
    (isClassDeclaration(own) || isFunctionDeclaration(own)) &&
    assignedTo(own, target).length === 0
  );
}

/**
 * Whether a read of what `reference` stands for is used so that a prototype's number key may be
 * written, keeping in `scan` the names written on a prototype.
 */
function handedOn(node: Node, reference: Reference, scan: Scan, path?: readonly string[]): boolean {
  const { at, parent } = useOf(node);
  if (discarded(parent, at) || compared(parent, at, reference)) return false;
  if (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
  ) {
    return memberHandedOn(parent, reference, scan);
  }
  if (PROTOTYPE_REFERENCES.has(reference)) {
    const use = { node, at, parent, path, inherited: reference === 'inherited' };
    return prototypeHandedOn(use, scan);
  }
  if (called(parent, at)) return calleeHandedOn(parent, reference);
  return !safeNonMemberUse(parent, at, { reference, path });
}

/** Judges a prototype reference outside a direct member read or passive comparison. */
function prototypeHandedOn(
  use: {
    readonly node: Node;
    readonly at: Node;
    readonly parent: Node;
    readonly path: readonly string[] | undefined;
    readonly inherited: boolean;
  },
  scan: Scan,
): boolean {
  const { node, at, parent, path, inherited } = use;
  // A constant that holds it is judged where it is read (`globalPath`, `heldReference`).
  if (heldWhole(parent, at)) return false;
  if (isCallExpression(parent) && isExpression(at) && argumentAt(parent, 0) === at) {
    const native = globalPath(unwrapped(parent.expression))?.join('.');
    return definedHandedOn({ call: parent, native, inherited }, scan);
  }
  if (inherited) {
    // What it hands on may install a field of any name there.
    if (!called(parent, at)) scan.names = undefined;
    return false;
  }
  // A write into the member reads nothing of it.
  if (plainlyWritten(node)) return false;
  if (called(parent, at)) return calleeHandedOn(parent, 'prototype');
  return !safeNonMemberUse(parent, at, { reference: 'prototype', path });
}

/** Whether a non-member, non-direct-call use of `at` cannot reach or write a prototype slot. */
function safeNonMemberUse(
  parent: Node,
  at: Node,
  target: { readonly reference: Reference; readonly path: readonly string[] | undefined },
): boolean {
  if (reflectedCalleeSafe(parent, at, target.reference)) return true;
  if (destructuredSafely(parent, at, target.path)) return true;
  if (isExpressionWithTypeArguments(parent)) return target.reference === 'constructor';
  return target.path !== undefined && heldWhole(parent, at);
}

/** Whether `parent` evaluates `at` and discards its result without running or storing it. */
function discarded(parent: Node, at: Node): boolean {
  if (isVoidExpression(parent) || isExpressionStatement(parent)) return true;
  return (
    isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.CommaToken &&
    parent.left === at
  );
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

/** Whether `parent` invokes, binds or constructs `at` via `Reflect` or a static caller safely. */
function reflectedCalleeSafe(parent: Node, at: Node, reference: Reference): boolean {
  if (!isCallExpression(parent) || !isExpression(at)) return false;
  if (CALLED.has(reference) && safeStaticThisArg(parent, at)) return true;
  const callee = globalPath(unwrapped(parent.expression))?.join('.');
  if (callee === 'Reflect.apply' && argumentAt(parent, 0) === at) return CALLED.has(reference);
  if (callee !== 'Reflect.construct' || reference !== 'constructor') return false;
  return argumentAt(parent, 0) === at || argumentAt(parent, 2) === at;
}

/** Whether an object pattern destructures only non-reaching or unexported-constant fields off `path`. */
function destructuredSafely(parent: Node, at: Node, path: readonly string[] | undefined): boolean {
  if (path === undefined || !isExpression(at)) return false;
  if (
    isVariableDeclaration(parent) &&
    parent.initializer === at &&
    isObjectBindingPattern(parent.name)
  ) {
    const local = !variableExported(parent);
    return parent.name.elements.every((element) =>
      safeBindingElement(parent, element, { local, path }),
    );
  }
  return (
    isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    parent.right === at &&
    isObjectLiteralExpression(parent.left) &&
    parent.left.properties.every(
      (property) =>
        !isSpreadAssignment(property) && plainDestructuredKey(path, patternKey(property)),
    )
  );
}

/** Whether one binding element off `path` reads a plain member or binds an unexported constant. */
function safeBindingElement(
  variable: VariableDeclaration,
  element: BindingElement,
  context: { readonly local: boolean; readonly path: readonly string[] },
): boolean {
  if (element.dotDotDotToken !== undefined) return false;
  const key = patternKey(element);
  if (plainDestructuredKey(context.path, key)) return true;
  return (
    context.local &&
    key !== undefined &&
    !REACHING_READS.has(key) &&
    unassignedPatternElement(variable, element)
  );
}

/** Whether destructuring `key` off `path` touches neither `REACHING_READS` nor a tracked global. */
function plainDestructuredKey(path: readonly string[], key: string | undefined): boolean {
  return (
    key !== undefined &&
    !REACHING_READS.has(key) &&
    globalReference(trimmedGlobalPath([...path, key])) === undefined
  );
}

/**
 * Whether `at` is what an unexported, unassigned constant holds whole, whose reads `globalPath`
 * follows to the same global path, or `heldReference` to the prototype it holds.
 */
function heldWhole(parent: Node, at: Node): boolean {
  return (
    isVariableDeclaration(parent) &&
    isExpression(at) &&
    parent.initializer === at &&
    unexportedConstant(parent)
  );
}

/**
 * Whether a member read off what `reference` stands for may reach a prototype's number key; `scan`
 * keeps the name it writes on a prototype, or that it may write one it cannot read.
 */
function memberHandedOn(member: Node, reference: Reference, scan: Scan): boolean {
  if (reference === 'reader') return !readerMemberSafe(member);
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
  } else if (read.key !== undefined && writtenMember(member)) scan.names?.add(read.key);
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
  return (
    operand.kind === SyntaxKind.NullKeyword || globalPathOf(operand)?.join('.') === 'undefined'
  );
}
