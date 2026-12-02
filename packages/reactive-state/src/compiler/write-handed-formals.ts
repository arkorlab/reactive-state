import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isNonNullExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isObjectBindingPattern,
  isArrayBindingPattern,
  isPropertyAccessExpression,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTypeNode,
  isTemplateExpression,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
  type Node,
  type NodeArray,
  type ParameterDeclaration,
  SyntaxKind,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedArgumentAt } from './cross-call-arguments.ts';
import { type BorrowedCall, borrowedCallsOf } from './cross-calls.ts';
import type { FrameBinding } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { readsBinding } from './scope.ts';
import type { Keys } from './write-declarations.ts';
import { referencesOf } from './write-handed-references.ts';
import { methodOf } from './written.ts';

/**
 * What a call hands the formals of a function it runs, and what each function the compile reads
 * may write of what it is handed (`formalsWritten`, read by `write-handed-uses.ts`): the ground of
 * `write-handed-values.ts`, which takes what a call hands a function that may write it for written.
 */

/** A function a call may run, whose body and formals the compile reads. */
export type Callable = Node & {
  readonly parameters: NodeArray<ParameterDeclaration>;
  readonly body?: Node | undefined;
};

/** The functions a callee may be, and whether it may be code of the application's the compile does not read. */
export interface Resolved {
  readonly functions: readonly Node[];
  readonly unread: boolean;
}

/** How a call's callee is read: the functions it may run, the classes it may construct. */
export interface Callees {
  readonly functionsOf: (callee: Expression, keys: Keys) => Resolved;
  readonly classesOf: (callee: Expression) => readonly ClassLikeDeclaration[];
  /** Whether every value `callee` may be is a class the compile reads (`classesOf`), which a construction of it runs alone. */
  readonly classesAlone: (callee: Expression) => boolean;
  /** Whether code may have given what `fn` holds a member `name` of its own: a `call`, `apply` or `bind` not the language's. */
  readonly replacedOn: (fn: Expression, name: string) => boolean;
  /** Whether what its module gives `fn` by `name` stands in for the language's member where `at`, a call, runs (`nativeShadowed`). */
  readonly nativeShadowed: (fn: Expression, name: string, at: Node) => boolean;
  /** What code gives a class's prototype — or, of `statics`, the class — by `name` besides what it declares (`givenOn`). */
  readonly givenOn: (
    made: ClassLikeDeclaration,
    name: string,
    statics: boolean,
  ) => Resolved | undefined;
  /** The global path of the language's function `callee` is, by itself or an immutable alias, imported too. */
  readonly nativePathOf: (callee: Expression) => string | undefined;
  /** Whether code in sight may change what the language's constructor `name` gives its instances (`nativeOpen`). */
  readonly nativeOpen: (name: string) => boolean;
  /**
   * Whether `call` writes nothing it is handed, and answers nothing of it to be written: a call of
   * a builder's function of Drizzle's, or one through the application's Drizzle of the database
   * (`WriteReading.drizzle`). None is, where the reading tells none.
   */
  readonly writesNothing?: (call: Node) => boolean;
  /**
   * What `call` keeps of what it is handed, for a method of what it answers to write into: of a
   * builder's class of Drizzle's made anew, `chunks` of `new SQL(chunks)` (`WriteReading.keeps`).
   * Nothing of a call that keeps none, and none does where the reading tells none.
   */
  readonly keepsHanded?: (call: Node) => readonly Expression[] | undefined;
}

/** What a call hands one formal position on, as written: an argument, a spread, a substitution. */
export interface Actual {
  /** The argument as written: the spread itself, of a spread. */
  readonly node: Node;
  /** What it hands: what a spread spreads, of a spread. */
  readonly value: Expression;
  /** The first formal position it may land at. */
  readonly index: number;
  /** Whether it may land at any position from there on: past a spread, or a list `apply` spreads. */
  readonly spread: boolean;
}

/** One way a call runs a function: what it calls, what that may run, and what it hands the formals. */
export interface Invocation {
  readonly callee: Expression | undefined;
  readonly resolved: Resolved;
  readonly actuals: readonly Actual[];
  /** What a borrowed call — `call`, `apply`, `bind`, `Reflect.apply` — hands the function as `this`. */
  readonly receiver?: Expression | undefined;
  /** Whether the call runs none of it: a `bind` whose function no code may run (`neverRun`). */
  readonly idle?: true | undefined;
}

/** The formal positions a function may write what it is handed at, and the first of a rest. */
export interface Written {
  readonly positions: ReadonlySet<number>;
  readonly from: number | undefined;
  /** The positions whose value the function only answers, through a call's answer, to its caller. */
  readonly returned: ReadonlySet<number>;
  /** The positions whose value it answers as it is, by a `return` or a `yield` of its own. */
  readonly answered: ReadonlySet<number>;
  /** The first position from which it may answer every one so: a rest formal's, or 0 of `arguments`. */
  readonly answeredFrom: number | undefined;
}

/** How deep a class's constructor is looked for through what it extends. */
const BASES = 8;

/** The modifiers that make a constructor's formal a property of the instance. */
const PROPERTIES: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.OverrideKeyword,
  SyntaxKind.PrivateKeyword,
  SyntaxKind.ProtectedKeyword,
  SyntaxKind.PublicKeyword,
  SyntaxKind.ReadonlyKeyword,
]);

/** Whether `left` is `right`, of nodes the compile reads by their kinds alone. */
export function sameNode(left: Node | undefined, right: Node | undefined): boolean {
  return left !== undefined && left === right;
}

/** Whether `node` is a function whose formals a call's actuals take. */
export function isCallable(node: Node): node is Callable {
  return (
    isFunctionDeclaration(node) ||
    isFunctionExpression(node) ||
    isArrowFunction(node) ||
    isMethodDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node)
  );
}

/** A callable's parameter list, including an empty list. */
export function listedParameters(node: {
  readonly parameters: readonly ParameterDeclaration[];
}): readonly ParameterDeclaration[] {
  return node.parameters;
}

/** A function's formals, but TypeScript's `this`, which no actual takes. */
export function formalsOf(fn: Callable): readonly ParameterDeclaration[] {
  return listedParameters(fn).filter(
    (each) => !isIdentifier(each.name) || each.name.text !== 'this',
  );
}

/** Whether a constructor's `formal` is a property of the instance it makes, which keeps what it is handed. */
export function isProperty(formal: ParameterDeclaration): boolean {
  return formal.modifiers?.some((modifier) => PROPERTIES.has(modifier.kind)) === true;
}

/** The declaration a name a pattern binds is declared by: its variable's, or its formal's. */
export function patternOwner(element: Node): FrameBinding | undefined {
  let at = element;
  while (isBindingElement(at) || isObjectBindingPattern(at) || isArrayBindingPattern(at))
    at = at.parent;
  return isVariableDeclaration(at) || isParameterDeclaration(at) ? at : undefined;
}

/**
 * Each argument at its formal position, past `offset` positions bound before it; from a spread on,
 * at any position from the count of arguments ahead of it that are not spreads, as a spread may be
 * empty. A negative offset reserves a receiver slot that an opaque spread may leave unfilled.
 */
function positional(given: readonly Expression[], offset = 0): readonly Actual[] {
  let fixed = offset;
  let spread = false;
  return given.map((argument) => {
    const spreads = isSpreadElement(argument);
    spread ||= spreads;
    const value = spreads ? argument.expression : argument;
    const actual = { node: argument, value, index: Math.max(0, fixed), spread };
    if (!spreads) fixed += 1;
    return actual;
  });
}

/** What a list spreads over the formals, as `apply` and `Reflect.apply` hand it: at any position. */
function listed(given: readonly Expression[], offset = 0): readonly Actual[] {
  return given.map((argument) => {
    return {
      node: argument,
      value: isSpreadElement(argument) ? argument.expression : argument,
      index: offset,
      spread: true,
    };
  });
}

/**
 * The constructors a construction of a class runs with what it is given: its own, or, where it has
 * none, what it extends runs, as far as `BASES` reaches; `undefined` where that is not read.
 */
function constructorsOf(
  made: ClassLikeDeclaration,
  callees: Callees,
  depth = 0,
): readonly Node[] | undefined {
  const own = made.members.find(
    (member) => isConstructorDeclaration(member) && member.body !== undefined,
  );
  if (own !== undefined) return [own];
  const base = extendedBy(made);
  if (base === undefined) return [];
  if (depth >= BASES) return undefined;
  const classes = callees.classesOf(base);
  // A base that may be something besides a class the compile reads may run any constructor.
  if (classes.length === 0 || !callees.classesAlone(base)) return undefined;
  const found: Node[] = [];
  for (const each of classes) {
    const runs = constructorsOf(each, callees, depth + 1);
    if (runs === undefined) return undefined;
    found.push(...runs);
  }
  return found;
}

/**
 * What constructing `callee` runs: a class's constructors, or a function a `new` calls; a name every
 * value of which is a class the compile reads is no function it does not read, as no function it
 * names runs, but one that may be another value besides — a formal, `cond ? Reader : Other` — may
 * be one.
 */
function constructed(callee: Expression, callees: Callees): Resolved {
  const made = callees.functionsOf(callee, []);
  const classes = callees.classesOf(callee);
  const runs = classes.map((each) => constructorsOf(each, callees));
  // A class the compile reads is no function it does not read; a value it may be besides is.
  const named =
    isIdentifier(unwrapped(callee)) && classes.length > 0 && callees.classesAlone(callee);
  return {
    functions: [...made.functions, ...runs.flatMap((each) => each ?? [])],
    unread: (made.unread && !named) || runs.includes(undefined),
  };
}

/** What a class extends, as its `extends` clause names it. */
function extendedBy(made: ClassLikeDeclaration): Expression | undefined {
  const base = made.heritageClauses
    ?.find((clause) => clause.token === SyntaxKind.ExtendsKeyword)
    ?.types.at(0);
  return base !== undefined && isExpressionWithTypeArguments(base) ? base.expression : undefined;
}

/** What `super(…)` runs: the constructor of what the class around it extends. */
function superConstructed(call: CallExpression, callees: Callees): Resolved {
  let at: Node = call;
  while (!isClassDeclaration(at) && !isClassExpression(at) && !isSourceFile(at)) at = at.parent;
  const base = isClassDeclaration(at) || isClassExpression(at) ? extendedBy(at) : undefined;
  return base === undefined ? { functions: [], unread: true } : constructed(base, callees);
}

/** What a borrowed call runs, the keys it is taken by, and what the call hands it as `this`. */
interface BorrowedSource {
  readonly source: Expression;
  readonly keys: Keys;
  readonly receiver: Expression | undefined;
}

/** What a native `call`, `apply` or `Reflect.apply` borrows, as `borrowedInvocations` reads it. */
function borrowedSource({ source, sourceKeys, receiver }: BorrowedCall): BorrowedSource {
  return { source, keys: sourceKeys, receiver };
}

/**
 * The functions a native `call`, `apply`, `bind` or `Reflect.apply` runs of what it borrows, with
 * what it hands their formals: past the receiver, each in turn, or a list spread at any position.
 * Where `checked`, one code may have given the function by that name makes the call unread.
 */
function borrowedInvocations(
  call: CallExpression,
  callees: Callees,
  checked: boolean,
): readonly Invocation[] {
  const callee = unwrapped(call.expression);
  const method = methodOf(call);
  const reflected = globalPathOf(callee)?.join('.') === 'Reflect.apply';
  let sources: readonly BorrowedSource[] = [];
  if (reflected || method === 'call' || method === 'apply')
    sources = borrowedCallsOf(call).map((each) => borrowedSource(each));
  else if (
    method === 'bind' &&
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee))
  )
    sources = [{ source: callee.expression, keys: [], receiver: boundReceiver(call) }];
  if (sources.length === 0) return [];
  // A `call`, `apply` or `bind` code may have given the function is no native one: it may be any —
  // but where what it was given is read as the callee itself (`checked` off).
  const member = isPropertyAccessExpression(callee) || isElementAccessExpression(callee);
  const replaced = member && method !== undefined && callees.replacedOn(callee.expression, method);
  if (checked && !reflected && replaced) return [unreadInvocation(call)];
  // What `bind` makes runs nothing where no code may call it: `void keep.bind(box)`.
  const idle = method === 'bind' && neverRun(call) ? true : undefined;
  const actuals = wrapperActuals(call, reflected, method);
  return sources.map(({ source, keys, receiver }) => {
    return {
      callee: source,
      resolved: callees.functionsOf(source, keys),
      actuals,
      receiver,
      idle,
    };
  });
}

/** An apply takes its one list slot. A call forwards the remaining positional arguments. */
function wrapperActuals(
  call: CallExpression,
  reflected: boolean,
  method: string | undefined,
): readonly Actual[] {
  if (reflected || method === 'apply')
    return listed(borrowedArgumentAt(call, reflected ? 2 : 1).map(({ value }) => value));
  const { given, reserved } = borrowedActuals(call);
  return positional(given, -reserved);
}

interface BorrowedActuals {
  readonly given: readonly Expression[];
  /** An unresolved leading spread may leave its receiver slot to the first later argument. */
  readonly reserved: 0 | 1;
}

/** One receiver value is consumed before formals take the remainder of a known argument prefix. */
function borrowedActuals(call: CallExpression): BorrowedActuals {
  const { arguments: given } = call;
  if (!given.some((argument) => isSpreadElement(argument)))
    return { given: given.slice(1), reserved: 0 };
  const prefix = framedArgumentPrefix(call, given, Infinity);
  if (!prefix.unknown && prefix.alternatives === undefined)
    return { given: prefix.values.slice(1), reserved: 0 };
  return possibleBorrowedActuals(call);
}

/** A leading unresolved spread can supply both the receiver and native actuals, or neither. */
function possibleBorrowedActuals(call: CallExpression): BorrowedActuals {
  const { arguments: given } = call;
  for (const [index, argument] of given.entries()) {
    if (!isSpreadElement(argument)) return { given: given.slice(index + 1), reserved: 0 };
    const spread = framedArgumentPrefix(call, [argument], Infinity);
    if (spread.unknown || spread.alternatives !== undefined)
      return { given: given.slice(index), reserved: 1 };
    if (spread.values.length > 0)
      return { given: [...spread.values.slice(1), ...given.slice(index + 1)], reserved: 0 };
  }
  return { given: [], reserved: 0 };
}

/**
 * Whether no code may run the function `made`, what a call answers, is: the answer discarded or
 * voided, or a `const` of its scope's own, which no module may import — no export marks it, and
 * no code reads it but to discard or void it, as an export list or `export default` would. One that
 * may leave — exported, assigned elsewhere, returned, yielded, thrown, stored, handed on — code out
 * of sight may run.
 */
export function neverRun(made: Node): boolean {
  const at = outermost(made);
  const { parent } = at;
  if (discards(parent)) return true;
  if (!isVariableDeclaration(parent) || !isIdentifier(parent.name)) return false;
  if (!sameNode(parent.initializer, at) || constantInitializer(parent.name) === undefined)
    return false;
  const statement = parent.parent.parent;
  const exported =
    isVariableStatement(statement) &&
    statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true;
  if (exported) return false;
  const bound = { name: parent.name, declaration: parent, scope: parent.getSourceFile() };
  return referencesOf(bound).every((use) => discards(outermost(use).parent));
}

/** Whether `parent` discards what it is given: a statement of it alone, `void`. */
function discards(parent: Node): boolean {
  return isExpressionStatement(parent) || isVoidExpression(parent);
}

/** `node` with the parentheses, assertions and non-null marks around it. */
function outermost(node: Node): Node {
  let at = node;
  while (
    isParenthesizedExpression(at.parent) ||
    isAsExpression(at.parent) ||
    isSatisfiesExpression(at.parent) ||
    isNonNullExpression(at.parent)
  )
    at = at.parent;
  return at;
}

/** A call of what the compile does not read, handed each of its arguments in turn. */
function unreadInvocation(call: CallExpression): Invocation {
  const actuals = positional(call.arguments);
  return { callee: call.expression, resolved: { functions: [], unread: true }, actuals };
}

/** The receiver of a bind, when the first value is known even through a fixed spread. */
function boundReceiver(call: CallExpression): Expression | undefined {
  const { arguments: given } = call;
  const first = given[0];
  if (first === undefined || !isSpreadElement(first)) return first;
  const prefix = framedArgumentPrefix(call, given, 1);
  return prefix.unknown || prefix.alternatives !== undefined ? undefined : prefix.values[0];
}

/**
 * Each way `node` — a call, a construction, a tagged template — runs a function with what it is
 * given: the callee itself, a `super` call's constructor, or, where the callee names no function
 * the compile reads, what a native `call`, `apply`, `bind` or `Reflect.apply` borrows.
 */
export function invocationsOf(node: Node, callees: Callees): readonly Invocation[] {
  if (isTaggedTemplateExpression(node)) return [taggedInvocation(node, callees)];
  if (isNewExpression(node)) {
    const bound = boundConstruction(node.expression, node.arguments ?? [], callees);
    if (bound !== undefined) return [bound];
    const actuals = positional(node.arguments ?? []);
    return [{ callee: node.expression, resolved: constructed(node.expression, callees), actuals }];
  }
  return isCallExpression(node) ? callInvocations(node, callees) : [];
}

/** What a tag hands at `index`, a substitution: at that formal alone. */
function substitution(value: Expression, index: number): Actual {
  return { node: value, value, index, spread: false };
}

/** What a tag runs: given the strings first, then each substitution in turn. */
export function taggedInvocation(node: TaggedTemplateExpression, callees: Callees): Invocation {
  const spans = isTemplateExpression(node.template) ? node.template.templateSpans : [];
  const actuals = spans.map((span, at) => substitution(span.expression, at + 1));
  return { callee: node.tag, resolved: callees.functionsOf(node.tag, []), actuals };
}

/** What a call runs: what `bind` made, a `super` call's constructor, `Reflect.construct`'s, the callee or what it borrows. */
function callInvocations(node: CallExpression, callees: Callees): readonly Invocation[] {
  const bound = boundInvocation(node, callees);
  if (bound !== undefined) return [bound];
  const actuals = positional(node.arguments);
  if (node.expression.kind === SyntaxKind.SuperKeyword)
    return [{ callee: undefined, resolved: superConstructed(node, callees), actuals }];
  if (callees.nativePathOf(node.expression) === 'Reflect.construct')
    return [reflectedConstruction(node, callees)];
  const direct = {
    callee: node.expression,
    resolved: callees.functionsOf(node.expression, []),
    actuals,
  };
  if (direct.resolved.functions.length === 0) {
    const borrowed = borrowedInvocations(node, callees, true);
    return borrowed.length > 0 ? borrowed : [direct];
  }
  // A method of the application's named `call`, `apply` or `bind` is the callee itself — of a
  // function, the language's may be still, beside what code gave it, which `direct` reads.
  if (direct.resolved.unread || !borrowsOff(node, callees)) return [direct];
  return [direct, ...borrowedInvocations(node, callees, false)];
}

/** The reflected target supplies the body; the second argument supplies an applied list. */
function reflectedConstruction(call: CallExpression, callees: Callees): Invocation {
  const [target, list] = call.arguments;
  if (target === undefined || isSpreadElement(target)) return unreadInvocation(call);
  const given = call.arguments.slice(
    1,
    list !== undefined && isSpreadElement(list) ? undefined : 2,
  );
  return (
    boundConstruction(target, given, callees, true) ?? {
      callee: target,
      resolved: constructed(target, callees),
      actuals: listed(given),
    }
  );
}

/**
 * Whether `call` reads `call`, `apply` or `bind` off what may be a function of the application's,
 * whose own is the language's still — but what its module gives it there as it loads (`nativeShadowed`).
 */
function borrowsOff(call: CallExpression, callees: Callees): boolean {
  const callee = unwrapped(call.expression);
  const method = methodOf(call);
  const borrowing = method === 'call' || method === 'apply' || method === 'bind';
  if (!borrowing || (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)))
    return false;
  const held = callees.functionsOf(callee.expression, []);
  const shadowed = callees.nativeShadowed(callee.expression, method, call);
  return !shadowed && (held.unread || held.functions.length > 0);
}

/**
 * What `callee`, a call's or a construction's, is made as, through the whole `const` names that
 * hold it: `run` of `const run = remember.bind(undefined, id)` is the `bind` call that made it.
 */
function madeByBind(callee: Expression): Expression {
  return constantOrigin(callee) ?? unwrapped(callee);
}

/** A bind consumes one receiver even when a spread also supplies the first bound arguments. */
function boundActuals(made: CallExpression, own: readonly Expression[]): readonly Actual[] {
  const { given } = borrowedActuals(made);
  return given.some((each) => isSpreadElement(each))
    ? listed([...given, ...own])
    : [...positional(given), ...positional(own, given.length)];
}

/**
 * A call of what a native `bind` made, `remember.bind(undefined, id)(holder)`, or of a name that
 * holds it: the function bound, handed the bound arguments first, then the call's; past a bound
 * spread, at any position.
 */
function boundInvocation(call: CallExpression, callees: Callees): Invocation | undefined {
  const made = madeByBind(call.expression);
  if (!isCallExpression(made) || methodOf(made) !== 'bind') return undefined;
  const method = unwrapped(made.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  // A `bind` code may have given the function made what it answers: it may be any function.
  if (callees.replacedOn(method.expression, 'bind')) return unreadInvocation(call);
  const resolved = callees.functionsOf(method.expression, []);
  const actuals = boundActuals(made, call.arguments);
  return { callee: method.expression, resolved, actuals, receiver: boundReceiver(made) };
}

/**
 * A construction of what a native `bind` made, `new (Keeper.bind(undefined, holder))()`: the class
 * bound, handed the bound arguments first, then the construction's; the `this` it was bound with
 * is none a construction uses. Where code may have given the class a `bind` of its own, the
 * construction stays as written: unread.
 */
function boundConstruction(
  target: Expression,
  given: readonly Expression[],
  callees: Callees,
  applied = false,
): Invocation | undefined {
  const made = madeByBind(target);
  if (!isCallExpression(made) || methodOf(made) !== 'bind') return undefined;
  const method = unwrapped(made.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  if (callees.replacedOn(method.expression, 'bind')) return undefined;
  const resolved = constructed(method.expression, callees);
  if (
    !resolved.unread &&
    resolved.functions.length === 0 &&
    callees.classesOf(method.expression).length === 0
  )
    return undefined;
  const actuals = applied ? boundAppliedActuals(made, given) : boundActuals(made, given);
  return { callee: method.expression, resolved, actuals };
}

/** An unknown reflected list follows the proved bound positions without supplying a receiver. */
function boundAppliedActuals(
  made: CallExpression,
  given: readonly Expression[],
): readonly Actual[] {
  const bound = boundActuals(made, []);
  const offset = bound.find((actual) => actual.spread)?.index ?? bound.length;
  return [...bound, ...listed(given, offset)];
}

/** Whether `written` — what a function may write of its formals — reaches what `actual` hands. */
export function writesAt(written: Written, actual: Actual, used = true): boolean {
  if (written.from !== undefined && (actual.spread || actual.index >= written.from)) return true;
  // What the function only answers is written where the caller uses what the call answers.
  const positions = used ? [...written.positions, ...written.returned] : [...written.positions];
  return actual.spread
    ? positions.some((position) => position >= actual.index)
    : positions.includes(actual.index);
}

/** Whether `written` — what a function may answer of its formals as they are — reaches what `actual` hands. */
export function answersAt(written: Written, actual: Actual): boolean {
  const { answered, answeredFrom } = written;
  if (answeredFrom !== undefined && (actual.spread || actual.index >= answeredFrom)) return true;
  return actual.spread
    ? [...answered].some((position) => position >= actual.index)
    : answered.has(actual.index);
}

/**
 * The reads of `arguments` in a function's own code — its body, and its formals' defaults, which
 * run where `arguments` is its own — which hands on every actual.
 */
export function argumentsReads(fn: Callable): readonly Identifier[] {
  if (isArrowFunction(fn) || fn.body === undefined) return [];
  const found: Identifier[] = [];
  const visit = (node: Node): void => {
    if (isTypeNode(node)) return;
    // A read of the binding, not a member or a key named `arguments`, `target.arguments`.
    if (isIdentifier(node) && node.text === 'arguments' && readsBinding(node)) {
      found.push(node);
      return;
    }
    // A nested function owns its body's arguments. A computed name evaluates in the outer scope.
    if (isCallable(node) && !isArrowFunction(node)) {
      node.forEachChild((child) => {
        if (isComputedPropertyName(child)) visit(child);
      });
      return;
    }
    node.forEachChild(visit);
  };
  for (const formal of fn.parameters) formal.forEachChild(visit);
  fn.body.forEachChild(visit);
  return found;
}

/** Whether a function's own code reads `arguments`, which hands on every actual. */
export function readsArguments(fn: Callable): boolean {
  return argumentsReads(fn).length > 0;
}

/** Whether `value` is a call's or a construction's argument — or its spread — that `call` hands on. */
export function isArgumentOf(call: Node, value: Node): boolean {
  return (
    (isCallExpression(call) || isNewExpression(call)) &&
    call.expression !== value &&
    (call.arguments?.some((argument) => argument === value) ?? false)
  );
}

/** Whether `node` holds `value` as one of what it is made of: an array, a condition's branch, a logical operand. */
export function holdsAsPart(node: Node, value: Node): boolean {
  if (isArrayLiteralExpression(node)) return true;
  if (isConditionalExpression(node)) return node.condition !== value;
  if (!isBinaryExpression(node)) return false;
  const operator = node.operatorToken.kind;
  return (
    operator === SyntaxKind.AmpersandAmpersandToken ||
    operator === SyntaxKind.BarBarToken ||
    operator === SyntaxKind.QuestionQuestionToken ||
    (operator === SyntaxKind.CommaToken && node.right === value)
  );
}
