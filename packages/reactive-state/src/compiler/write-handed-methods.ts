import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
  type Node,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { outermost } from './write-handed-bound.ts';
import { type Callees, neverRun, sameNode, type Written } from './write-handed-formals.ts';
import { argumentWrites, CALLBACKS, writesAny, writtenContainer } from './write-handed-natives.ts';
import { callbackMethodMayWrite } from './write-handed-receiver-methods.ts';
import { referencesOf } from './write-handed-references.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';
import { methodOf } from './written.ts';

/**
 * How a function uses what a formal holds where it calls a method of it (`write-handed-uses.ts`):
 * the language's array and text methods that change nothing they are called on read it — text,
 * a number or a boolean answers nothing of it; an element or a new array may hold what it held —
 * and so do those that call a function they are given with its elements, where that function
 * writes nothing it is handed. Any other method may write it through `this`. A method of the
 * application's that takes one of these names is read as the language's. And how a method of the
 * language's arrays, `Map`s and `Set`s uses what the container holds (`containerUse`), where a
 * function it is given may write it (`callbackWrites`).
 */

/** How a method call uses what it is called on: reads it alone, answers what may hold of it, writes it. */
export type MethodUse = 'reads' | 'answers' | 'writes';

/** Of text and of arrays, the methods whose answer is new and holds nothing of what they are called on. */
const READING: ReadonlySet<string> = new Set([
  'charAt',
  'charCodeAt',
  'codePointAt',
  'endsWith',
  'every',
  'findIndex',
  'findLastIndex',
  'forEach',
  'includes',
  'indexOf',
  'join',
  'keys',
  'lastIndexOf',
  'localeCompare',
  'normalize',
  'padEnd',
  'padStart',
  'repeat',
  'replace',
  'replaceAll',
  'some',
  'split',
  'startsWith',
  'substring',
  'toFixed',
  'toLocaleLowerCase',
  'toLocaleString',
  'toLocaleUpperCase',
  'toLowerCase',
  'toPrecision',
  'toString',
  'toUpperCase',
  'trim',
  'trimEnd',
  'trimStart',
]);

/** Of arrays, the methods whose answer — an element, a new array, an iterator — may hold an element. */
const ANSWERING: ReadonlySet<string> = new Set([
  'at',
  'concat',
  'entries',
  'filter',
  'find',
  'findLast',
  'flat',
  'flatMap',
  'map',
  'reduce',
  'reduceRight',
  'slice',
  'toReversed',
  'toSorted',
  'toSpliced',
  'values',
  'with',
]);

/** The methods of a function that call it, as another: none of what holds it is written by them. */
const CALLING: ReadonlySet<string> = new Set(['apply', 'bind', 'call']);

/** Of arrays, `Map`s and `Set`s, the methods none of the sets above names, which store, take or answer what they hold. */
const HOLDING: ReadonlySet<string> = new Set([
  'add',
  'clear',
  'copyWithin',
  'delete',
  'fill',
  'get',
  'has',
  'pop',
  'push',
  'reverse',
  'set',
  'shift',
  'sort',
  'splice',
  'unshift',
]);

/** Whether `name` is one of the language's array and text methods that change nothing they are called on. */
export function isLanguageMethod(name: string | undefined): boolean {
  return name !== undefined && (READING.has(name) || ANSWERING.has(name) || CALLING.has(name));
}

/** Names that read a container's own API, instead of one of its iterated elements. */
export function isContainerMember(name: string): boolean {
  return name === 'length' || name === 'size' || isLanguageMethod(name) || HOLDING.has(name);
}

/**
 * How a call of the method `name` uses what it is called on: `writes` where it is none of the
 * language's reading methods, or where a function it is given may write what it is handed
 * (`writesGiven`, as `callbackWrites` reads it), which it may call with an element; `keys` off what
 * is not shown an array or a `Map` whose keys hold none answers what a `Set` holds (`keysReadOnly`).
 */
export function methodUse(
  name: string | undefined,
  writesGiven: () => boolean,
  at?: Node,
  callees?: Callees,
): MethodUse {
  if (name === undefined) return 'writes';
  if (CALLING.has(name)) return 'reads';
  if (!READING.has(name) && !ANSWERING.has(name)) return 'writes';
  if (
    at !== undefined &&
    callees !== undefined &&
    CALLBACKS.has(name) &&
    callbackMethodMayWrite(at, name, callees)
  )
    return 'writes';
  if (writesGiven()) return 'writes';
  if (name === 'keys' && at !== undefined && callees !== undefined)
    return memberKeysReadOnly(at, callees) ? 'reads' : 'answers';
  return READING.has(name) ? 'reads' : 'answers';
}

/**
 * Whether the function `call`, a call of the method `name`, is given first may write what it is
 * handed, which the method hands it of what it holds: one the compile reads that writes a formal,
 * or one it does not read, whatever else the callee may be.
 */
export function callbackWrites(
  call: CallExpression,
  name: string | undefined,
  callees: Callees,
  written: (fn: Node) => Written,
): boolean {
  const [first] = call.arguments;
  if (first === undefined || name === undefined || !CALLBACKS.has(name)) return false;
  const { functions, unread } = callees.functionsOf(first, []);
  return unread || functions.some((fn) => writesAny(fn, written));
}

/**
 * How `call`, a `bind` of a method of the language's to `value` — what the walk reads — as `this`,
 * uses it where code may run what `bind` made (`neverRun`), directly or through its own `call` or
 * `apply`: `reads` of a reading method (`boundUse`); `writes` of one that may change it, or answers
 * what it holds, which no read here follows, and of one the compile cannot prove the language's
 * (`BoundMethod.proved`). `undefined` of another call, of a method this cannot name, or of a
 * `bind` no code runs.
 */
export function boundMethodUse(
  call: Node,
  value: Node,
  callees: Callees,
  written: (fn: Node) => Written,
): 'reads' | 'writes' | undefined {
  if (!isCallExpression(call) || methodOf(call) !== 'bind') return undefined;
  if (!sameNode(call.arguments[0], value)) return undefined;
  const method = boundMethod(call, callees);
  if (method === undefined || neverRun(call)) return undefined;
  if (!method.proved) return 'writes';
  // A function a call of what `bind` made is handed runs with what it runs on, which it may write.
  const writesGiven = (): boolean =>
    CALLBACKS.has(method.name) && boundCallbacksWrite(call, callees, written);
  return boundUse(method, writesGiven) === 'reads' ? 'reads' : 'writes';
}

/**
 * A method `bind` binds: its name, the keyed collection of the language's it is one of where the
 * code shows that, and whether the compile proves it the language's method its name says
 * (`proved`) — not one of a prototype code may change, or of a keyed collection the code
 * constructs whose own the compile cannot prove (`collectionOf`), which may answer what it holds
 * where an array's method of that name reads, `keys`.
 */
interface BoundMethod {
  readonly name: string;
  readonly collection: string | undefined;
  readonly proved: boolean;
}

/** The methods of a keyed collection of the language's that read what they run on alone, and those that answer what it holds. */
interface CollectionMethods {
  readonly reading: ReadonlySet<string>;
  readonly answering: ReadonlySet<string>;
}

/**
 * The keyed collections of the language's, by their constructors, and their methods that read what
 * they run on alone — `has`, `forEach` given a function that writes nothing it is handed — and those
 * that answer what it holds; any other of theirs changes it.
 */
const COLLECTIONS: ReadonlyMap<string, CollectionMethods> = new Map([
  [
    'Map',
    {
      reading: new Set(['forEach', 'has']),
      answering: new Set(['entries', 'get', 'keys', 'values']),
    },
  ],
  [
    'Set',
    { reading: new Set(['forEach', 'has']), answering: new Set(['entries', 'keys', 'values']) },
  ],
  ['WeakMap', { reading: new Set(['has']), answering: new Set(['get']) }],
  ['WeakSet', { reading: new Set(['has']), answering: new Set<string>() }],
]);

/**
 * How a method `bind` binds uses what it runs on: of a keyed collection of the language's, as its
 * own methods do (`COLLECTIONS`); of another, as the language's array and text methods by that name
 * do, or `writes` of a name none of them takes (`methodUse`).
 */
function boundUse(method: BoundMethod, writesGiven: () => boolean): MethodUse {
  const kinds = method.collection === undefined ? undefined : COLLECTIONS.get(method.collection);
  if (kinds === undefined) return methodUse(method.name, writesGiven);
  if (kinds.reading.has(method.name)) return writesGiven() ? 'writes' : 'reads';
  return kinds.answering.has(method.name) ? 'answers' : 'writes';
}

/**
 * Whether what `call`, a `bind`, makes may be handed first a function that may write what it is
 * handed, or one the compile does not read (`argumentWrites`): the first `bind` hands it, where it
 * hands any — past a spread, any may be — else what a call of it where it is made hands it, or
 * each call of the `const` of its scope it initializes; any where that is read otherwise — handed
 * on, run by `call` or `apply`, exported — or held otherwise.
 */
function boundCallbacksWrite(
  call: CallExpression,
  callees: Callees,
  written: (fn: Node) => Written,
): boolean {
  // What `bind` hands the method itself comes first: the function, where it hands one.
  const captured = call.arguments.slice(1);
  if (captured.some((each) => isSpreadElement(each))) return true;
  const [first] = captured;
  if (first !== undefined) return argumentWrites(first, true, callees, written);
  const made = outermost(call);
  const { parent } = made;
  if (isCallExpression(parent) && parent.expression === made)
    return writerHanded(parent, callees, written);
  if (!isVariableDeclaration(parent) || !isIdentifier(parent.name) || exported(parent)) return true;
  if (!sameNode(parent.initializer, made) || constantInitializer(parent.name) === undefined)
    return true;
  const bound = { name: parent.name, declaration: parent, scope: parent.getSourceFile() };
  return referencesOf(bound).some((use) => {
    const at = outermost(use);
    const { parent: user } = at;
    if (isCallExpression(user) && user.expression === at)
      return writerHanded(user, callees, written);
    return !isExpressionStatement(user) && !isVoidExpression(user);
  });
}

/** Whether `call` hands first a function that may write what it is handed, or one the compile does not read. */
function writerHanded(
  call: CallExpression,
  callees: Callees,
  written: (fn: Node) => Written,
): boolean {
  const [first] = call.arguments;
  return first !== undefined && argumentWrites(first, true, callees, written);
}

/** Whether `declaration`'s statement marks it exported, which code out of sight may call. */
function exported(declaration: VariableDeclaration): boolean {
  const statement = declaration.parent.parent;
  return (
    isVariableStatement(statement) &&
    statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true
  );
}

/**
 * The method `call`, a `bind`, binds: one of a prototype by its path (`prototypeMethod`), or one
 * read off what `bind` binds it to by its name (`memberMethod`).
 */
function boundMethod(call: CallExpression, callees: Callees): BoundMethod | undefined {
  const path = callees.nativePathOf(call.expression)?.split('.') ?? [];
  return path.includes('prototype') ? prototypeMethod(path, callees) : memberMethod(call, callees);
}

/**
 * The method a `bind` of a prototype's member binds, by its path — `Array.prototype.push`,
 * `Map.prototype.get` — proved the language's where no module may change that prototype; one code
 * may change holds whatever method code gave it under the name, unproved.
 */
function prototypeMethod(path: readonly string[], callees: Callees): BoundMethod | undefined {
  const at = path.lastIndexOf('prototype');
  const name = path[at + 1];
  if (name === undefined) return undefined;
  const root = path[at - 1];
  if (root === undefined || callees.nativeOpen(root))
    return { name, collection: undefined, proved: false };
  return { name, collection: COLLECTIONS.has(root) ? root : undefined, proved: true };
}

/**
 * The method `call`, a `bind`, binds where it reads it off what it binds it to by its name: of the
 * collection a `const` holds where the code shows it its own (`collectionOf`), whatever the
 * collection holds, where no code it is handed to may replace that method before `bind` binds it
 * (`collectionConfined`); of a member that runs none of the application's functions, by its name,
 * `values.at`, off an array, an object or text the code writes (`plainReceiver`); unproved off
 * anything else, a keyed collection reached through an alias, `const alias = seen`, or one the
 * compile cannot trace, whose method of that name may answer what it holds; none of one the
 * compile does not read, whose invocation reads as it is.
 */
function memberMethod(call: CallExpression, callees: Callees): BoundMethod | undefined {
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const bound = unwrapped(callee.expression);
  if (!isPropertyAccessExpression(bound) && !isElementAccessExpression(bound)) return undefined;
  const name = frameMemberName(bound);
  if (name === undefined) return undefined;
  const collection = collectionOf(bound.expression, name, callees);
  if (collection !== undefined && collectionConfined(bound.expression, call, callees, collection))
    return { name, collection, proved: true };
  const { functions, unread } = callees.functionsOf(bound, []);
  // A method of the application's the compile reads is run as it is: what it does with `this` is read.
  if (!plainReceiver(bound.expression))
    return !unread && functions.length > 0
      ? undefined
      : { name, collection: undefined, proved: false };
  if (unread || functions.length > 0) return undefined;
  return { name, collection: undefined, proved: true };
}

/**
 * Whether `receiver`, through whole `const` aliases (`constantOrigin`), is an array, an object or
 * text the code writes: no keyed collection, whose methods of an array's names answer what it
 * holds where the array's read — `keys`.
 */
function plainReceiver(receiver: Expression): boolean {
  const origin = constantOrigin(receiver);
  if (origin === undefined) return false;
  if (isArrayLiteralExpression(origin) || isObjectLiteralExpression(origin)) return true;
  return (
    isStringLiteral(origin) ||
    isNoSubstitutionTemplateLiteral(origin) ||
    isTemplateExpression(origin)
  );
}

/**
 * The keyed collection of the language's `receiver` is: a `const`'s construction of one, of which no
 * code gives a member `name`, one under a key the compile cannot read, or a prototype — nor may
 * code in sight change what that collection gives its instances (`nativeOpen`).
 */
function collectionOf(receiver: Expression, name: string, callees: Callees): string | undefined {
  const at = unwrapped(receiver);
  if (!isIdentifier(at)) return undefined;
  const held = constantInitializer(at);
  const made = held === undefined ? undefined : unwrapped(held);
  if (made === undefined || !isNewExpression(made)) return undefined;
  const path = callees.nativePathOf(made.expression);
  if (path === undefined || prototypesGiven(at).length > 0 || !COLLECTIONS.has(path))
    return undefined;
  if (callees.nativeOpen(path)) return undefined;
  const replaced = membersGiven(at).some(({ path: keys }) => {
    const [first] = keys;
    return first === undefined || first === name || first === '__proto__';
  });
  return replaced ? undefined : path;
}

/** The language's methods that run a function with the first they are given as its `this`. */
const BINDING: ReadonlySet<string> = new Set(['apply', 'bind', 'call']);

/**
 * The comparisons that test a value without converting it — not `==`, which may run its `valueOf`,
 * nor `instanceof`, which hands it to the right side's `Symbol.hasInstance`.
 */
const TESTS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
]);

/**
 * The methods of the language's prototypes that read no member of the `this` they run with that
 * code can give it — its own properties alone, or the data a collection keeps — by the constructor
 * whose prototype holds them; any other, `toString`, `join`, `toLocaleString`, may read one.
 */
const SLOT_READERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Map', new Set(['clear', 'delete', 'entries', 'get', 'has', 'keys', 'set', 'values'])],
  ['Object', new Set(['hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable'])],
  ['Set', new Set(['add', 'clear', 'delete', 'entries', 'has', 'keys', 'values'])],
  ['WeakMap', new Set(['delete', 'get', 'has', 'set'])],
  ['WeakSet', new Set(['add', 'delete', 'has'])],
]);

/**
 * Whether the collection `receiver` reads, a whole `const` of the module's own that no `export`
 * hands its importers, stays where the code reads it until `bound` binds its method: no read of it
 * that may run before then — earlier in the function, in a closure that may run first, on a loop's
 * later turn (`argumentArrayExposed`) — but the `this` of that `bind`, or one that keeps it
 * (`keptUse`). None hands it to code that may replace a method of it before the bind takes that
 * method; a read after the bind changes none it took.
 */
function collectionConfined(
  receiver: Expression,
  bound: CallExpression,
  callees: Callees,
  collection: string,
): boolean {
  const at = unwrapped(receiver);
  if (!isIdentifier(at)) return false;
  const selected = frameBindingOf(at);
  if (selected === undefined || selected.keys.length > 0) return false;
  const { binding } = selected;
  if (!isVariableDeclaration(binding) || exported(binding)) return false;
  const kept = (use: Identifier): boolean =>
    sameNode(outermost(use), bound.arguments[0]) || keptUse(use, callees, collection);
  return !argumentArrayExposed(receiver, new Set([selected.binding]), kept, {
    reached: true,
    through: bound.end,
  });
}

/**
 * Whether `use`, a read of the keyed collection of the language's `collection`, keeps it where the
 * code reads it (`collectionConfined`), running no code it may have been given: a member read off
 * it, not called, or a method of its own called on it (`ownMethod`); the `this` a `bind`, `call` or
 * `apply` runs a function with that reads no member of it (`keptThis`); a test of it that converts
 * it to nothing (`testedAlone`).
 */
function keptUse(use: Identifier, callees: Callees, collection: string): boolean {
  const outer = outermost(use);
  const { parent } = outer;
  if (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === outer
  )
    return !calledMember(parent) || ownMethod(use, parent, collection);
  if (
    isCallExpression(parent) &&
    BINDING.has(methodOf(parent) ?? '') &&
    sameNode(parent.arguments[0], outer)
  )
    return keptThis(use, parent, callees, collection);
  return testedAlone(parent, outer);
}

/**
 * Whether `parent` only tests `value`, converting it to nothing that may run a member of its own —
 * `Symbol.toPrimitive`, `valueOf`, `toString`: `typeof`, `!`, a strict comparison, a key looked for
 * in it.
 */
function testedAlone(parent: Node, value: Node): boolean {
  if (isTypeOfExpression(parent)) return true;
  if (isPrefixUnaryExpression(parent)) return parent.operator === SyntaxKind.ExclamationToken;
  if (!isBinaryExpression(parent)) return false;
  if (parent.operatorToken.kind === SyntaxKind.InKeyword) return parent.right === value;
  return TESTS.has(parent.operatorToken.kind);
}

/**
 * Whether `call`, a `bind`, `call` or `apply` that runs a function with `use`'s collection as its
 * `this`, runs one that reads no member of it code may give it: a method of its own (`ownMethod`),
 * or one of a prototype of the language's no module may change that reads none (`SLOT_READERS`),
 * `Object.prototype.hasOwnProperty`, where no code gives it a member of its own at all — not
 * `Array.prototype.toString`, which calls its `join`.
 */
function keptThis(
  use: Identifier,
  call: CallExpression,
  callees: Callees,
  collection: string,
): boolean {
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const method = unwrapped(callee.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return false;
  const holder = unwrapped(method.expression);
  if (isIdentifier(holder) && sameBinding(holder, use)) return ownMethod(use, method, collection);
  const [root, prototype, name, ...rest] = callees.nativePathOf(method)?.split('.') ?? [];
  if (root === undefined || name === undefined || prototype !== 'prototype' || rest.length > 0)
    return false;
  if (SLOT_READERS.get(root)?.has(name) !== true || callees.nativeOpen(root)) return false;
  return membersGiven(use).length === 0;
}

/**
 * Whether `member`, read off `use`'s collection, is a method of its own that runs no code it may
 * have been given: one of its prototype's, or of `Object.prototype`, that reads no member of what
 * it runs on (`SLOT_READERS`), by a name no code gives it — not `toLocaleString`, which calls its
 * `toString`, nor `forEach`, which hands it to a function.
 */
function ownMethod(use: Identifier, member: Node, collection: string): boolean {
  const name = frameMemberName(member);
  if (name === undefined) return false;
  const reads =
    SLOT_READERS.get(collection)?.has(name) === true ||
    SLOT_READERS.get('Object')?.has(name) === true;
  if (!reads) return false;
  return !membersGiven(use).some(({ path: keys }) => {
    const [first] = keys;
    return first === undefined || first === name;
  });
}

/** Whether `name` reads the variable `other` reads. */
function sameBinding(name: Identifier, other: Identifier): boolean {
  const binding = frameBindingOf(other)?.binding;
  return binding !== undefined && frameBindingOf(name)?.binding === binding;
}

/** Whether `member` is called on what it is read off: a call of it, or a tag. */
function calledMember(member: Node): boolean {
  const outer = outermost(member);
  const { parent } = outer;
  if (isCallExpression(parent)) return sameNode(parent.expression, outer);
  return isTaggedTemplateExpression(parent) && sameNode(parent.tag, outer);
}

/** The language's array constructors and factories whose `keys` yields numeric indices alone. */
const ARRAY_MAKERS: ReadonlySet<string> = new Set([
  'Array',
  'Array.from',
  'Array.fromAsync',
  'Array.of',
]);

/**
 * How a call of the method `name` of an array, a `Map` or a `Set` uses what the container holds:
 * `reads` where what it answers is new — `keys` on an array or a `Map` whose keys hold none, not a
 * `Set`, whose `keys` answers its values (`keysReadOnly`); `answers` where its answer may hold it;
 * `writes` of a name none of the language's containers' methods take, which may be a library's.
 */
export function containerUse(
  name: string | undefined,
  receiver: Expression,
  callees: Callees,
): MethodUse {
  if (name === undefined) return 'writes';
  if (name === 'keys') return keysReadOnly(receiver, callees) ? 'reads' : 'answers';
  if (READING.has(name) || CALLING.has(name)) return 'reads';
  return ANSWERING.has(name) || HOLDING.has(name) ? 'answers' : 'writes';
}

/** Whether the receiver of `at`, a member read of `keys`, answers indices or scalar keys alone. */
function memberKeysReadOnly(at: Node, callees: Callees): boolean {
  const member = unwrapped(at as Expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  return keysReadOnly(member.expression, callees);
}

/**
 * Whether `keys` on `receiver` answers fresh indices or primitive keys alone — of an array or a
 * `Map` whose keys hold no formal — rather than held values as `Set.prototype.keys` does.
 */
function keysReadOnly(receiver: Expression, callees: Callees): boolean {
  const origin = originOfContainer(receiver, callees);
  if (origin === undefined) return false;
  if (!callees.nativeOpen('Array')) {
    if (isArrayLiteralExpression(origin)) return true;
    const maker =
      isCallExpression(origin) || isNewExpression(origin)
        ? callees.nativePathOf(origin.expression)
        : undefined;
    if (maker !== undefined && ARRAY_MAKERS.has(maker)) return true;
  }
  return (
    !callees.nativeOpen('Map') &&
    isNewExpression(origin) &&
    callees.nativePathOf(origin.expression) === 'Map' &&
    unhandedMapKeys(origin.arguments ?? [])
  );
}

/** The array or collection `receiver` is made as, where no code replaces its `keys` or prototype. */
function originOfContainer(receiver: Expression, callees: Callees): Expression | undefined {
  let at = unwrapped(receiver);
  if (isIdentifier(at) && writtenContainer(at, 'keys', callees)) {
    const declaration = frameDeclarationOf(at);
    return declaration !== undefined &&
      isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined
      ? unwrapped(declaration.initializer)
      : undefined;
  }
  const passed = new Set<Node>();
  while (isIdentifier(at)) {
    if (!unpatchedKeys(at)) return undefined;
    const held = constantInitializer(at);
    if (held === undefined || passed.has(held)) return undefined;
    passed.add(held);
    at = unwrapped(held);
  }
  return at;
}

/** Whether no code gives `name` a prototype, a `keys` member, or a member by an unknown key. */
function unpatchedKeys(name: Identifier): boolean {
  if (prototypesGiven(name).length > 0) return false;
  return membersGiven(name).every(
    (given) =>
      given.path[0] !== undefined && given.path[0] !== 'keys' && given.path[0] !== '__proto__',
  );
}

/** Whether `new Map(given)` starts empty or from tuple literals whose keys are primitive literals. */
function unhandedMapKeys(given: readonly Expression[]): boolean {
  if (given.length === 0) return true;
  const [first] = given;
  if (first === undefined || given.length > 1 || isSpreadElement(first)) return false;
  const entries = constantOrigin(first);
  if (entries === undefined || !isArrayLiteralExpression(entries)) return false;
  return entries.elements.every((entry) => {
    if (isSpreadElement(entry)) return false;
    const pair = constantOrigin(entry);
    if (pair === undefined || !isArrayLiteralExpression(pair)) return false;
    const [key] = pair.elements;
    return key !== undefined && !isSpreadElement(key) && scalarKey(key);
  });
}

/** Whether `value`, through whole `const` aliases, is a primitive literal that holds no formal. */
function scalarKey(value: Expression): boolean {
  const at = constantOrigin(value);
  if (at === undefined) return false;
  if (isStringLiteral(at) || isNumericLiteral(at) || isNoSubstitutionTemplateLiteral(at))
    return true;
  return (
    at.kind === SyntaxKind.TrueKeyword ||
    at.kind === SyntaxKind.FalseKeyword ||
    at.kind === SyntaxKind.NullKeyword ||
    at.kind === SyntaxKind.BigIntLiteral
  );
}
