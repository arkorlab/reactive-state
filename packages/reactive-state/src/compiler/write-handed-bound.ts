import {
  type CallExpression,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExportAssignment,
  isExportSpecifier,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isModuleDeclaration,
  isNewExpression,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateSpan,
  isVariableDeclaration,
  isVariableStatement,
  type NewExpression,
  type Node,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import {
  type Callable,
  type Callees,
  formalsOf,
  invocationsOf,
  isCallable,
  isProperty,
  readsArguments,
  sameNode,
} from './write-handed-formals.ts';
import { holdingConst, strongestUse } from './write-handed-held-consts.ts';
import { referencesOf } from './write-handed-references.ts';
import { keyedRead, ownedBy, reads } from './write-handed-syntax.ts';
import { memberName } from './write-member-names.ts';
import { writtenBy } from './written.ts';

/**
 * What a formal may hold where every call of its function is in sight (`boundActuals`), for
 * `unknownCallee` to read whether calling it may run a function of the application's: of a function
 * called where it is written, `(write => write(holder))(remember)`, what that call hands; of one
 * handed straight to a call of functions the compile reads that do nothing with the formal it lands
 * at but call it, what those calls hand; and of a method of an object no code reads but the
 * language's Promises — `await`, `Promise.resolve` — which call its `then` with their own `resolve`
 * and `reject`, or a formal no code reads, nothing of the application's. Of any other — a function
 * a name holds, one handed to the language or a library, one a function keeps or hands on — what
 * any code hands it: `undefined`.
 */

/** The expression `node` is, past the parentheses, assertions and `!` written around it. */
export function outermost(node: Node): Node {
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

/** What `given`, a call's arguments, hands at `index`: nothing past its end, `undefined` past a spread. */
function actualsAt(given: readonly Expression[], index: number): readonly Expression[] | undefined {
  for (const [at, each] of given.entries()) {
    if (isSpreadElement(each)) return undefined;
    if (at === index) return [each];
  }
  return [];
}

/** The calls of `fn`'s formal at `index` in its own code, where calling it is all it does with it. */
function callsOfFormal(fn: Node, index: number): readonly CallExpression[] | undefined {
  if (!isCallable(fn) || fn.body === undefined || readsArguments(fn)) return undefined;
  const formals = formalsOf(fn);
  const rest = formals.findIndex((each) => each.dotDotDotToken !== undefined);
  if (rest !== -1 && rest <= index) return undefined;
  const formal = formals[index];
  if (formal === undefined) return [];
  if (!isIdentifier(formal.name) || isProperty(formal)) return undefined;
  const calls: CallExpression[] = [];
  const bound = { name: formal.name, declaration: formal, path: [], scope: fn };
  for (const reference of referencesOf(bound)) {
    const at = outermost(reference);
    if (!isCallExpression(at.parent) || at.parent.expression !== at) return undefined;
    calls.push(at.parent);
  }
  return calls;
}

/** What the calls of each of `functions`' formal at `from` hand at `index`; `undefined` where one does more with it. */
function calledWith(
  functions: readonly Node[],
  from: number,
  index: number,
): readonly Expression[] | undefined {
  const found: Expression[] = [];
  for (const runs of functions) {
    const calls = callsOfFormal(runs, from);
    if (calls === undefined) return undefined;
    for (const each of calls) {
      const bound = actualsAt(each.arguments, index);
      if (bound === undefined) return undefined;
      found.push(...bound);
    }
  }
  return found;
}

/** What the functions `call` runs hand the formal at `index` of `argument`, a function it is handed. */
function handedOn(
  call: CallExpression | NewExpression,
  argument: Node,
  index: number,
  callees: Callees,
): readonly Expression[] | undefined {
  const found: Expression[] = [];
  let handed = false;
  for (const { resolved, actuals } of invocationsOf(call, callees)) {
    const actual = actuals.find((each) => sameNode(each.node, argument));
    if (actual === undefined) continue;
    handed = true;
    if (actual.spread || resolved.unread || resolved.functions.length === 0) return undefined;
    const bound = calledWith(resolved.functions, actual.index, index);
    if (bound === undefined) return undefined;
    found.push(...bound);
  }
  return handed ? found : undefined;
}

/** Whether no function `call` runs reads the formal `argument` lands at: none calls what it is handed. */
function ignoredBy(
  call: CallExpression | NewExpression,
  argument: Node,
  callees: Callees,
): boolean {
  let handed = false;
  for (const { resolved, actuals } of invocationsOf(call, callees)) {
    const actual = actuals.find((each) => sameNode(each.node, argument));
    if (actual === undefined) continue;
    handed = true;
    if (actual.spread || resolved.unread || resolved.functions.length === 0) return false;
    if (resolved.functions.some((runs) => callsOfFormal(runs, actual.index)?.length !== 0))
      return false;
  }
  return handed;
}

/** Whether `node` reads `this` or `super` anywhere in it, through which a method may be called or replaced. */
export function readsThis(node: Node): boolean {
  let found = false;
  const visit = (each: Node): void => {
    if (found) return;
    if (each.kind === SyntaxKind.ThisKeyword || each.kind === SyntaxKind.SuperKeyword) {
      found = true;
      return;
    }
    each.forEachChild(visit);
  };
  node.forEachChild(visit);
  return found;
}

/** The operators whose expression answers an operand as it is: `&&`, `||`, `??`. */
const PASSING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** How code uses what `this` holds: changes it — or hands it on, where code may — answers it, reads it. */
type ThisUse = 'changes' | 'answers' | 'reads';

/**
 * Whether `fn`, an accessor, a method or a function a call borrows, may change what its `this`
 * holds: its own code reads `this` or `super` but to read a member off it, or, past the members it
 * reads off it in turn — `this.box.current` — writes, deletes or calls the last, or hands it on:
 * puts it into an object or an array, spreads it, hands it to a call, gives it to a name, throws or
 * yields it, or answers it from a function within it (`thisUse`). Reading it alone changes nothing,
 * nor does `fn`'s own `return` of it (`answersThis`); a function of its own, but an arrow, and a
 * class have a `this` of their own.
 */
export function changesThis(fn: Node): boolean {
  return thisReads(fn).some((use) => thisUse(use, fn) === 'changes');
}

/** Whether `fn`'s own `return` answers a member of its `this`, or one read off it in turn, and may answer what `this` holds. */
export function answersThis(fn: Node): boolean {
  return thisReads(fn).some((use) => thisUse(use, fn) === 'answers');
}

/**
 * Whether `fn` may change what its `this` holds but by answering it (`changesThis`): `this`, or the
 * last member read off it in turn, that its own `return` answers as it is or within an object or an
 * array written there (`answeredWithin`), what a call that runs it answers holds, read where that
 * answer is read.
 */
export function changesThisUnanswered(fn: Node): boolean {
  return thisReads(fn).some((use) => thisUse(use, fn) === 'changes' && !answeredWithin(use, fn));
}

/**
 * Whether what `use`, a read of `this` in `fn`, reads — it, or the last member read off it in turn —
 * is what `fn`'s own `return` answers, as it is or within the objects and arrays written there.
 */
function answeredWithin(use: Node, fn: Node): boolean {
  let at = flowsTo(lastMember(use));
  for (;;) {
    const { parent } = at;
    if (isReturnStatement(parent) || (isArrowFunction(parent) && sameNode(parent.body, at)))
      return ownedBy(parent, fn as Callable);
    const holder = writtenInto(at);
    if (holder === undefined) return false;
    at = flowsTo(outermost(holder));
  }
}

/** The object or the array `at` is written into: as a member's value, an element or a spread of it. */
function writtenInto(at: Node): Node | undefined {
  const { parent } = at;
  if (isArrayLiteralExpression(parent)) return parent;
  if (isSpreadElement(parent) && isArrayLiteralExpression(parent.parent)) return parent.parent;
  const member =
    (isPropertyAssignment(parent) && sameNode(parent.initializer, at)) ||
    isSpreadAssignment(parent);
  return member && isObjectLiteralExpression(parent.parent) ? parent.parent : undefined;
}

/** The reads of `this` and `super` of `fn`'s own code: in it, and in the arrows within it. */
function thisReads(fn: Node): readonly Node[] {
  const found: Node[] = [];
  const visit = (each: Node): void => {
    if (each.kind === SyntaxKind.ThisKeyword || each.kind === SyntaxKind.SuperKeyword) {
      found.push(each);
      return;
    }
    const own = (isCallable(each) && !isArrowFunction(each)) || isClassLike(each);
    if (!own) each.forEachChild(visit);
  };
  fn.forEachChild(visit);
  return found;
}

/**
 * How `use`, a read of `this` in `fn`, uses what `this` holds: changes it where it reads it whole,
 * or writes or calls a member of it (`memberRead`, `calledOff`), or past the members read off it in
 * turn writes, deletes, calls or hands on the last (`valueUse`).
 */
function thisUse(use: Node, fn: Node): ThisUse {
  if (!memberRead(use))
    return valueUse(flowsTo(outermost(use)), fn) === 'answers' ? 'answers' : 'changes';
  if (calledOff(use)) return 'changes';
  const last = lastMember(use);
  if (sameNode(writtenBy(last.parent), last)) return 'changes';
  return usedValue(flowsTo(last), fn);
}

/**
 * How `at`, a value read off `this`, is used: as `valueUse` reads it, or, where a whole `const`
 * name holds it, as each read of the name uses it — a member of it read, written or called, the
 * name answered, handed on.
 */
function usedValue(at: Node, fn: Node): ThisUse {
  const holder = holdingConst(at);
  if (holder === undefined) return valueUse(at, fn);
  return strongestUse(holder, (reference) =>
    memberRead(reference) ? thisUse(reference, fn) : usedValue(flowsTo(outermost(reference)), fn),
  );
}

/** The last of the members read off `use` in turn: `this.box.current` of `this`. */
function lastMember(use: Node): Node {
  let at = outermost(use);
  for (;;) {
    const { parent } = at;
    const member = isPropertyAccessExpression(parent) || isElementAccessExpression(parent);
    if (!member || !sameNode(parent.expression, at)) return at;
    at = outermost(parent);
  }
}

/** Where `node`'s value flows past the expressions that answer it as it is: `&&`, `||`, `??`, a branch, a comma's right side. */
function flowsTo(node: Node): Node {
  let at = node;
  for (;;) {
    const { parent } = at;
    const operator = isBinaryExpression(parent) ? parent.operatorToken.kind : undefined;
    const passes =
      (operator !== undefined && PASSING.has(operator)) ||
      (operator === SyntaxKind.CommaToken &&
        isBinaryExpression(parent) &&
        sameNode(parent.right, at)) ||
      (isConditionalExpression(parent) && !sameNode(parent.condition, at));
    if (!passes) return at;
    at = outermost(parent);
  }
}

/**
 * How `at`, a value read off `this`, is used in `fn`: called or handed on changes what `this`
 * holds; `fn`'s own `return` answers it, another's hands it on; a condition, a comparison,
 * arithmetic, text, `await` read it alone.
 */
function valueUse(at: Node, fn: Node): ThisUse {
  const { parent } = at;
  const callee =
    ((isCallExpression(parent) || isNewExpression(parent)) && sameNode(parent.expression, at)) ||
    (isTaggedTemplateExpression(parent) && sameNode(parent.tag, at));
  if (callee) return 'changes';
  if (isReturnStatement(parent) || (isArrowFunction(parent) && sameNode(parent.body, at)))
    return ownedBy(parent, fn as Callable) ? 'answers' : 'changes';
  const alone =
    reads(parent, at) ||
    isTemplateSpan(parent) ||
    isAwaitExpression(parent) ||
    isPrefixUnaryExpression(parent) ||
    isPostfixUnaryExpression(parent);
  if (alone) return 'reads';
  if (!isBinaryExpression(parent)) return 'changes';
  const operator = parent.operatorToken.kind;
  const assigning = operator >= SyntaxKind.FirstAssignment && operator <= SyntaxKind.LastAssignment;
  return assigning ? 'changes' : 'reads';
}

/** Whether `use`, a read of an object, reads a member off it that a call runs, with it as `this`. */
function calledOff(use: Node): boolean {
  const member = outermost(outermost(use).parent);
  const { parent } = member;
  return isCallExpression(parent) && parent.expression === member;
}

/** Whether `node` is a class, which has a `this` of its own. */
function isClassLike(node: Node): boolean {
  return isClassDeclaration(node) || isClassExpression(node);
}

/** Whether `member`, of an object the code writes, is an accessor that may change what the object holds (`changesThis`). */
export function changingAccessor(member: Node): boolean {
  const accessor = isGetAccessorDeclaration(member) || isSetAccessorDeclaration(member);
  return accessor && changesThis(member);
}

/**
 * The reads of `value`, an object: where it is written, or each read of the `const` of its own it
 * initializes, which no module imports; `undefined` of any other name it initializes.
 */
export function usesOf(value: Node): readonly Node[] | undefined {
  const at = outermost(value);
  const declaration = at.parent;
  if (!isVariableDeclaration(declaration)) return [at];
  if (!sameNode(declaration.initializer, at) || !isIdentifier(declaration.name)) return undefined;
  if (constantInitializer(declaration.name) === undefined) return undefined;
  const statement = declaration.parent.parent;
  const exported =
    isVariableStatement(statement) &&
    statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true;
  if (exported) return undefined;
  const bound = { name: declaration.name, declaration, path: [], scope: at.getSourceFile() };
  return referencesOf(bound);
}

/** A name the values of a callee are read through, and whether it names the object a method is read off as it is (`whole`). */
export interface ReadThrough {
  readonly name: Identifier;
  readonly whole: boolean;
}

/** No reads that hand what a name holds on to another name read the same way. */
const UNLINKED: ReadonlySet<Node> = new Set();

/**
 * Whether `callee`, a member read off a name of the module's own, may have been replaced by code
 * that name is handed to or read whole by (`exposedName`).
 */
export function exposedReceiver(callee: Expression): boolean {
  const at = unwrapped(callee);
  if (!isPropertyAccessExpression(at) && !isElementAccessExpression(at)) return false;
  const receiver = unwrapped(at.expression);
  if (!isIdentifier(receiver)) return false;
  const declaration = frameDeclarationOf(receiver);
  const object =
    declaration !== undefined && isVariableDeclaration(declaration)
      ? declaration.initializer
      : undefined;
  const exposure = { key: frameMemberName(at), object, linked: UNLINKED };
  return exposedName({ name: receiver, whole: true }, exposure);
}

/**
 * What `exposedName` reads a name's reads by: the member it looks for, the object that holds it,
 * the reads that hand it on to another name read the same way, and which reads hand the object to
 * code that may replace a member of it (`handsOn`) — every one but those `exposedName` excuses,
 * where unsaid.
 */
export interface Exposure {
  readonly key: string | undefined;
  readonly object: Expression | undefined;
  readonly linked: ReadonlySet<Node>;
  readonly handsOn?: ((use: Node) => boolean) | undefined;
}

/**
 * Whether the member `key` of `object`, which a name of the module's own holds — as it is,
 * `whole`, or within what it holds — may have been replaced by code that name is
 * handed to, stored, spread, returned or read whole by: some code reads the name but to read a
 * member off it (`memberRead`), to give it another value, which hands on none it held (`rebinds`),
 * as one of the reads `linked` that hand what it holds to another name read the same way, or — of
 * an object the code writes whose member writes run no code of its own (`plainObject`), which it
 * names as it is — to write another member it names (`otherWritten`).
 */
export function exposedName(through: ReadThrough, exposure: Exposure): boolean {
  const { key, object, linked, handsOn } = exposure;
  const declaration = frameDeclarationOf(through.name);
  if (declaration === undefined || !isVariableDeclaration(declaration)) return false;
  if (!isIdentifier(declaration.name)) return false;
  // An export's own module may hand it on too; what importers do is read where it is read through.
  const scope = through.name.getSourceFile();
  const bound = { name: declaration.name, declaration, path: [], scope };
  // A write of another member may run a setter, a trap, a class's code, which may replace this one.
  const plain = through.whole && plainObject(object);
  return referencesOf(bound).some((use) => {
    return (
      !memberRead(use) &&
      !rebinds(use) &&
      !linked.has(use) &&
      !exportedAt(use) &&
      !givesMember(use, key) &&
      !(plain && otherWritten(use, key)) &&
      (handsOn === undefined || handsOn(use))
    );
  });
}

/** The operators that give what they assign into a value: `=`, `||=`, `&&=`, `??=`. */
const GIVING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/**
 * Whether `use`, a read of a name, gives it the member `key` — or one by a key the compile cannot
 * read — a value, which is read with what it holds as code assigns it later (`membersGiven`):
 * `helpers.save = …`.
 */
function givesMember(use: Node, key: string | undefined): boolean {
  const at = outermost(use);
  const member = at.parent;
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const name = frameMemberName(member);
  if (!sameNode(member.expression, at) || (name !== undefined && name !== key)) return false;
  const outer = outermost(member);
  const { parent } = outer;
  return (
    isBinaryExpression(parent) &&
    sameNode(parent.left, outer) &&
    GIVING.has(parent.operatorToken.kind)
  );
}

/** Whether `use`, a read of a name, names what its module exports: an export list's name, an `export default`. */
function exportedAt(use: Node): boolean {
  const { parent } = outermost(use);
  return isExportSpecifier(parent) || isExportAssignment(parent);
}

/** Whether `use`, a read of a name, is what a plain assignment gives another value: `native = { … }`. */
function rebinds(use: Node): boolean {
  const at = outermost(use);
  const { parent } = at;
  return (
    isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    sameNode(parent.left, at)
  );
}

/**
 * Whether `value` is an object the code writes whose members a write or a read runs no code of
 * that may change them: no accessor that may (`changingAccessor`), no spread, which may bring one,
 * no `__proto__`.
 */
function plainObject(value: Expression | undefined): boolean {
  const object = value === undefined ? undefined : unwrapped(value);
  if (object === undefined || !isObjectLiteralExpression(object)) return false;
  return object.properties.every((each) => {
    if (isSpreadAssignment(each) || changingAccessor(each)) return false;
    return memberName(each.name) !== '__proto__';
  });
}

/** Whether `use`, a read of an object, only writes a member of it it names, which is not `name`. */
function otherWritten(use: Node, name: string | undefined): boolean {
  const at = outermost(use);
  const member = at.parent;
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const key = frameMemberName(member);
  if (key === undefined || key === name || key === '__proto__' || member.expression !== at)
    return false;
  const outer = outermost(member);
  return sameNode(writtenBy(outer.parent), outer);
}

/**
 * Whether `use`, a read of an object, reads a member off it alone: no write of one, no other use of
 * it whole. One it takes by a key the compile cannot name reads it alone where that is all it does
 * with it (`keyedRead`): `this[key]` writes no more than `this.name` does.
 */
export function memberRead(use: Node): boolean {
  const at = outermost(use);
  const member = at.parent;
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  if (member.expression !== at) return false;
  const outer = outermost(member);
  if (frameMemberName(member) === undefined && !keyedRead(outer)) return false;
  const { parent } = outer;
  return (
    !sameNode(writtenBy(parent), outer) &&
    !isArrayLiteralExpression(parent) &&
    !isObjectLiteralExpression(parent) &&
    !isPropertyAssignment(parent) &&
    !isSpreadElement(parent) &&
    !isSpreadAssignment(parent)
  );
}

/** The object `fn` is a method of, as written: a method, or a function a member is written as. */
function ownerObject(fn: Node): ObjectLiteralExpression | undefined {
  if (isMethodDeclaration(fn)) return isObjectLiteralExpression(fn.parent) ? fn.parent : undefined;
  if (!isArrowFunction(fn) && !isFunctionExpression(fn)) return undefined;
  const member = outermost(fn).parent;
  return isPropertyAssignment(member) && isObjectLiteralExpression(member.parent)
    ? member.parent
    : undefined;
}

/** Whether `use`, a read of an object, hands it to the language's Promises alone, or to a formal no code reads. */
function adopted(use: Node, callees: Callees): boolean {
  const at = outermost(use);
  const { parent } = at;
  if (isAwaitExpression(parent)) return true;
  if ((!isCallExpression(parent) && !isNewExpression(parent)) || parent.expression === at)
    return false;
  if (isCallExpression(parent) && callees.nativePathOf(parent.expression) === 'Promise.resolve')
    return true;
  return ignoredBy(parent, at, callees);
}

/**
 * Whether `fn` is a method of an object no code calls a method of but the language's Promises,
 * which call its `then` with their own `resolve` and `reject`: one no code reads but `await`,
 * `Promise.resolve` and a formal no code reads, which reads neither `this` nor `super`.
 */
function adoptedOnly(fn: Node, callees: Callees): boolean {
  const object = ownerObject(fn);
  if (object === undefined || readsThis(object)) return false;
  return usesOf(object)?.every((use) => adopted(use, callees)) === true;
}

/**
 * What `formal` may hold of what the application's code hands it, where every call of its function
 * is in sight: none of it, `[]`, of a method of an object only the language's Promises call; else
 * the actuals the calls of its function hand it; `undefined` where code out of sight may call it.
 */
export function boundActuals(
  formal: ParameterDeclaration,
  callees: Callees,
): readonly Expression[] | undefined {
  const fn = formal.parent;
  if (!isCallable(fn) || !isIdentifier(formal.name) || formal.dotDotDotToken !== undefined)
    return undefined;
  const index = formalsOf(fn).indexOf(formal);
  if (index === -1) return undefined;
  const bound = boundByCalls(fn, index, callees);
  // A default a call that hands nothing there, or `undefined`, leaves the formal holding.
  const fallback = formal.initializer === undefined ? [] : [formal.initializer];
  return bound === undefined ? undefined : [...bound, ...fallback];
}

/**
 * What the calls of `fn`, a function its module declares once and does not export, hand its formal
 * at `index`, where code reads its name but to call it; `undefined` where code hands it on, reads
 * it otherwise, or exports it, or where another declaration shares its name.
 */
function declaredCalls(fn: FunctionDeclaration, index: number): readonly Expression[] | undefined {
  const { name } = fn;
  if (name === undefined || redeclared(fn, name.text) || exportedFunction(fn)) return undefined;
  const found: Expression[] = [];
  const uses = referencesOf({ name, declaration: fn, scope: fn.getSourceFile() });
  for (const use of uses) {
    const at = outermost(use);
    const call = at.parent;
    if (!isCallExpression(call) || !sameNode(call.expression, at)) return undefined;
    const actuals = actualsAt(call.arguments, index);
    if (actuals === undefined) return undefined;
    found.push(...actuals);
  }
  return found;
}

/** Whether a declaration beside `fn` in its scope shares its name `text`: an overload, a namespace. */
function redeclared(fn: FunctionDeclaration, text: string): boolean {
  let found = false;
  fn.parent.forEachChild((each) => {
    if (each === fn || found) return;
    const named = (each as { readonly name?: Node }).name;
    const declares =
      isFunctionDeclaration(each) || isModuleDeclaration(each) || isClassDeclaration(each);
    found = declares && named !== undefined && isIdentifier(named) && named.text === text;
  });
  return found;
}

/** Whether a module exports `fn`: marked so, or named in an export list or an `export default`. */
function exportedFunction(fn: FunctionDeclaration): boolean {
  const marked = fn.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true;
  if (marked || fn.name === undefined) return true;
  const { text } = fn.name;
  let listed = false;
  const visit = (node: Node): void => {
    if (listed) return;
    if (isExportSpecifier(node)) listed = (node.propertyName ?? node.name).getText() === text;
    else if (isExportAssignment(node))
      listed = isIdentifier(node.expression) && node.expression.text === text;
    else node.forEachChild(visit);
  };
  fn.getSourceFile().forEachChild(visit);
  return listed;
}

/** What the calls of `fn` in sight hand its formal at `index`; `undefined` where code out of sight may call it. */
function boundByCalls(
  fn: Node,
  index: number,
  callees: Callees,
): readonly Expression[] | undefined {
  if (adoptedOnly(fn, callees)) return [];
  if (isFunctionDeclaration(fn)) return declaredCalls(fn, index);
  if (!isArrowFunction(fn) && !isFunctionExpression(fn)) return undefined;
  const argument = outermost(fn);
  const call = argument.parent;
  if (!isCallExpression(call) && !isNewExpression(call)) return undefined;
  // Called where it is written: what that call hands.
  if (call.expression === argument) return actualsAt(call.arguments ?? [], index);
  return handedOn(call, argument, index, callees);
}
