import {
  type Expression,
  type GetAccessorDeclaration,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isConstructorDeclaration,
  isDoStatement,
  isElementAccessExpression,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isIfStatement,
  isMethodDeclaration,
  isNewExpression,
  isObjectBindingPattern,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSwitchStatement,
  isTaggedTemplateExpression,
  isTemplateSpan,
  isTypeNode,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
  isWhileStatement,
  type Identifier,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type PropertyName,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { constantOf, declaredOf, readsOf } from './declared-names.ts';
import { primitiveOperand, primitiveWrite, standing, writesInto } from './primitive-writes.ts';
import { keyName, memberName } from './write-member-names.ts';

/**
 * Whether the functions of an object's literal keep the members the language calls of it as the
 * literal shows them (`keepsMembers`): a proxy's handler, whose traps the language calls as its
 * methods (`proxy-handlers.ts`), and a hook of text (`hooked-answers.ts`). Each `this` and `super`
 * within it stands where a member is read for a value no code takes on — answered by the literal's
 * own member's function, tested, handed to an operator that answers a primitive, of a `const`'s
 * pattern of keys too, `const { prefix } = this` — or written at a key that names no trap with a
 * primitive (`primitive-writes.ts`): `this.count += 1`, `return this.box`. One handed on, answered
 * by a function of another literal, `{ read: () => this.box }`, answered itself,
 * compared or called a method of, a member written within or called a method of, a member handed on
 * or given to a name, or one written at a trap's key — `this.get = …`, `return this`, `this.pick()`,
 * `this.box.inner = viewer`, `this.box.push(…)`, `Object.assign(this.box, …)` — keeps none. And a
 * trap a member names rather than writes there — a function a name holds, one a getter answers —
 * keeps them where the code shows that function and that its name holds no other: a function
 * declared the code assigns nowhere, one a `const` is given (`namedKept`).
 */

/** The traps the language calls of a proxy's handler, by name. */
export const TRAPS: ReadonlySet<string> = new Set([
  'apply',
  'construct',
  'defineProperty',
  'deleteProperty',
  'get',
  'getOwnPropertyDescriptor',
  'getPrototypeOf',
  'has',
  'isExtensible',
  'ownKeys',
  'preventExtensions',
  'set',
  'setPrototypeOf',
]);

/** Whether each object's literal's functions keep its members (`keepsMembers`), once read. */
const KEPT = new WeakMap<ObjectLiteralExpression, boolean>();

/** The operators that answer either of what they are handed: `read ?? fallback`. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** Whether `node` stands as a branch of what a condition or an operator of either answers. */
function eitherOf(node: Node): boolean {
  const { parent } = node;
  return (
    (isConditionalExpression(parent) && parent.condition !== node) ||
    (isBinaryExpression(parent) && EITHER.has(parent.operatorToken.kind))
  );
}

/** `node` as the value it may be stands: past parentheses, assertions and a condition's branches. */
export function branchOf(node: Node): Node {
  let at = standing(node);
  while (eitherOf(at)) {
    at = standing(at.parent);
  }
  return at;
}

/** What `given` may be as the code writes it: itself, past a condition's branches and `??`'s kin. */
export function branchValues(given: Expression): readonly Expression[] {
  const found: Expression[] = [];
  const pending = [given];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = unwrapped(each);
    if (isConditionalExpression(at)) {
      pending.push(at.whenTrue, at.whenFalse);
    } else if (isBinaryExpression(at) && EITHER.has(at.operatorToken.kind)) {
      pending.push(at.left, at.right);
    } else {
      found.push(at);
    }
  }
  return found;
}

/** Whether `node` is a function of its own, whose `return`s answer of it alone. */
function answersApart(node: Node): boolean {
  return (
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isFunctionDeclaration(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isConstructorDeclaration(node)
  );
}

/** Whether `node` is a class, whose members' functions have a `this` of their own. */
function isClassLike(node: Node): boolean {
  return isClassDeclaration(node) || isClassExpression(node);
}

/** The function a `return` (`node`) answers of: the nearest around it; none at a module's top. */
export function answering(node: Node): Node | undefined {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (answersApart(at)) {
      return at;
    }
  }
  return undefined;
}

/** What each `return` of `getter`'s own answers: none of a function within it. */
export function returnedBy(getter: GetAccessorDeclaration): readonly Expression[] {
  const found: Expression[] = [];
  const visit = (node: Node): void => {
    if (isReturnStatement(node) && node.expression !== undefined) {
      found.push(node.expression);
    }
    if (!answersApart(node)) {
      node.forEachChild(visit);
    }
  };
  getter.body?.forEachChild(visit);
  return found;
}

/** `used`, a member read of `this`, past the members read of it in turn: `this.box.inner`. */
function chainOf(used: Node): Node {
  let at = used;
  while (
    (isPropertyAccessExpression(at.parent) || isElementAccessExpression(at.parent)) &&
    at.parent.expression === at
  ) {
    at = standing(at.parent);
  }
  return at;
}

/**
 * Whether a value read of `this` (`end`, as it stands) stands where no code takes it on (see above):
 * answered — what a trap or a hook of `literal` answers, which the walk follows — tested, or handed
 * to an operator that answers a primitive — past a condition's branches and `??`'s kin.
 */
function readAlone(end: Node, literal: ObjectLiteralExpression): boolean {
  const at = branchOf(end);
  const { parent } = at;
  if (isReturnStatement(parent)) {
    // What a function within answers goes on in the code around it: a member's own answer alone.
    return memberFunction(answering(parent), literal);
  }
  if (isArrowFunction(parent)) {
    return parent.body === at && memberFunction(parent, literal);
  }
  if (isVariableDeclaration(parent)) {
    // A `const` given it, each of whose reads stands so in turn.
    const given: Node | undefined = parent.initializer;
    return (
      given === at &&
      isIdentifier(parent.name) &&
      constantOf(parent) &&
      readsOf(parent).every((read) => readAlone(standing(read), literal))
    );
  }
  return readAtOnce(at);
}

/**
 * Whether `at`, a value read of `this` as `readAlone` stands it, is read where it stands and goes
 * no further: a statement of its own, a template's, tested, or handed to an operator that answers
 * a primitive.
 */
function readAtOnce(at: Node): boolean {
  const { parent } = at;
  if (
    isExpressionStatement(parent) ||
    isTemplateSpan(parent) ||
    isPrefixUnaryExpression(parent) ||
    isTypeOfExpression(parent) ||
    isVoidExpression(parent)
  ) {
    return true;
  }
  if (isBinaryExpression(parent)) {
    return primitiveOperand(parent, at);
  }
  return (
    ((isIfStatement(parent) ||
      isWhileStatement(parent) ||
      isDoStatement(parent) ||
      isSwitchStatement(parent)) &&
      parent.expression === at) ||
    (isConditionalExpression(parent) && parent.condition === at)
  );
}

/**
 * Whether `fn` is a function a member of `literal` is — a method, an accessor, or a function a
 * member is given, of either branch of a condition — whose answer is the member's own, which the
 * language reads as a trap's or a hook's: not one of another literal, `{ read: () => this.box }`
 * within a trap, whose answer the code that calls it takes on.
 */
function memberFunction(fn: Node | undefined, literal: ObjectLiteralExpression): boolean {
  if (fn === undefined) {
    return false;
  }
  if (isMethodDeclaration(fn) || isGetAccessorDeclaration(fn) || isSetAccessorDeclaration(fn)) {
    return fn.parent === literal;
  }
  const member = branchOf(fn).parent;
  return isPropertyAssignment(member) && member.parent === literal;
}

/**
 * Whether `fn`, a function the code declares or a `const` is given, reads a `this` of its own: one
 * no function within it but an arrow, nor a class, has as its own.
 */
function mentionsThis(fn: Node): boolean {
  let found = false;
  const visit = (at: Node): void => {
    if (found || (isTypeNode(at) && !isExpressionWithTypeArguments(at))) {
      return;
    }
    if (at.kind === SyntaxKind.ThisKeyword || at.kind === SyntaxKind.SuperKeyword) {
      found = true;
      return;
    }
    if ((isArrowFunction(at) || !answersApart(at)) && !isClassLike(at)) {
      at.forEachChild(visit);
    }
  };
  fn.forEachChild(visit);
  return found;
}

/** Whether `end` is what a call or a construction calls, or a template's tag: a method of it. */
function calledAt(end: Node): boolean {
  const { parent } = end;
  return (
    ((isCallExpression(parent) || isNewExpression(parent)) && parent.expression === end) ||
    (isTaggedTemplateExpression(parent) && parent.tag === end)
  );
}

/**
 * The reads of `name`, a name a pattern of `declaration` binds, in the scope that declares it: each
 * of its text but a member's name it reads or a literal writes — of a nearer declaration of the
 * name too, which reads no less.
 */
function boundReads(declaration: VariableDeclaration, name: Identifier): readonly Identifier[] {
  const statement = declaration.parent.parent;
  const scope = isVariableStatement(statement) ? statement.parent : statement;
  const reads: Identifier[] = [];
  const visit = (at: Node): void => {
    if (isTypeNode(at) && !isExpressionWithTypeArguments(at)) {
      return;
    }
    const { parent } = at;
    if (
      at !== name &&
      isIdentifier(at) &&
      at.text === name.text &&
      !((isPropertyAccessExpression(parent) || isPropertyAssignment(parent)) && parent.name === at)
    ) {
      reads.push(at);
    }
    at.forEachChild(visit);
  };
  scope.forEachChild(visit);
  return reads;
}

/**
 * Whether `declaration`, a `const` that takes `this` apart by a pattern of its members, reads each
 * as a member read of `this` stands (`readAlone`): of a key the code spells — no rest, no pattern
 * within, no `__proto__` — a name each of whose reads stands so in turn.
 */
function takenApartAlone(
  declaration: VariableDeclaration,
  literal: ObjectLiteralExpression,
): boolean {
  const pattern = declaration.name;
  if (!isObjectBindingPattern(pattern) || !constantOf(declaration)) {
    return false;
  }
  return pattern.elements.every((element) => {
    const { name, propertyName } = element;
    if (name === undefined || element.dotDotDotToken !== undefined || !isIdentifier(name)) {
      return false;
    }
    const key = propertyName === undefined ? name.text : memberName(propertyName);
    return (
      key !== undefined &&
      key !== '__proto__' &&
      boundReads(declaration, name).every((read) => boundReadAlone(read, literal))
    );
  });
}

/**
 * Whether a read of a name a pattern of `this` binds (`read`) stands as a member read of `this`
 * stands (`readOfSelf`): past the members it reads in turn, of none called — of a member written
 * within, a primitive put — read alone (`readAlone`), `prefix.length === key.length`.
 */
function boundReadAlone(read: Identifier, literal: ObjectLiteralExpression): boolean {
  const used = standing(read);
  const end = chainOf(used);
  if (calledAt(end)) {
    return false;
  }
  if (end !== used) {
    return writesInto(end) ? primitiveWrite(end) : readAlone(end, literal);
  }
  return !writesInto(used) && readAlone(used, literal);
}

/** Whether a `this` or a `super` (`node`) within `literal` stands where `keepsMembers` lets it (above). */
function readOfSelf(node: Node, literal: ObjectLiteralExpression): boolean {
  const at = standing(node);
  const access = at.parent;
  const given: Node | undefined = isVariableDeclaration(access) ? access.initializer : undefined;
  if (given === at && isVariableDeclaration(access)) {
    return takenApartAlone(access, literal);
  }
  if (
    !(isPropertyAccessExpression(access) || isElementAccessExpression(access)) ||
    access.expression !== at
  ) {
    return false;
  }
  const used = standing(access);
  const end = chainOf(used);
  if (calledAt(end)) {
    return false;
  }
  if (end !== used) {
    // A write within a member puts what it writes in what the member holds: `this.box.inner = viewer`.
    return writesInto(end) ? primitiveWrite(end) : readAlone(end, literal);
  }
  if (!writesInto(used)) {
    return readAlone(used, literal);
  }
  const key = isPropertyAccessExpression(access)
    ? access.name.text
    : keyName(access.argumentExpression);
  return key !== undefined && key !== '__proto__' && !TRAPS.has(key) && primitiveWrite(used);
}

/** Whether each `this` and `super` within `literal` stands where `keepsMembers` lets it (above). */
function selfKept(literal: ObjectLiteralExpression): boolean {
  let keeps = true;
  const visit = (at: Node): void => {
    if (!keeps || (isTypeNode(at) && !isExpressionWithTypeArguments(at))) {
      return;
    }
    if (
      (at.kind === SyntaxKind.ThisKeyword || at.kind === SyntaxKind.SuperKeyword) &&
      !readOfSelf(at, literal)
    ) {
      keeps = false;
      return;
    }
    at.forEachChild(visit);
  };
  literal.forEachChild(visit);
  return keeps;
}

/**
 * Whether `value`, a function a member names or writes there, keeps the literal's members (see
 * above): a function written there, read with the literal; an arrow, which has no `this` of its
 * own; one of the language's, `Reflect.get`, or none; a function declared of the name the code
 * assigns nowhere, or one a `const` is given, by `selfKept` — and of a trap's member (`trap`), none
 * the code does not show: `{ set: write.bind(undefined) }`, `{ set: helpers.write }`, a `let`'s.
 */
function functionKept(value: Expression, trap: boolean): boolean {
  if (
    isArrowFunction(value) ||
    isFunctionExpression(value) ||
    globalPathOf(value) !== undefined ||
    value.kind === SyntaxKind.NullKeyword
  ) {
    return true;
  }
  // A function the literal names, which the walk does not hand the literal as its `this`, keeps
  // its members where it reads no `this` of its own.
  const declared = isIdentifier(value) ? declaredOf(value) : undefined;
  if (declared !== undefined && isFunctionDeclaration(declared)) {
    return (
      !mentionsThis(declared) && readsOf(declared).every((read) => !writesInto(standing(read)))
    );
  }
  const given = declared !== undefined && constantOf(declared) ? declared.initializer : undefined;
  const initial = given === undefined ? undefined : unwrapped(given);
  if (initial !== undefined && (isArrowFunction(initial) || isFunctionExpression(initial))) {
    return isArrowFunction(initial) || !mentionsThis(initial);
  }
  return !trap;
}

/** Whether a member named `name` may be a trap: of a trap's name, or one the compile cannot read. */
function trapNamed(name: PropertyName): boolean {
  const key = memberName(name);
  return key === undefined || TRAPS.has(key);
}

/**
 * Whether a function a member of a literal names rather than writes there keeps its members as the
 * literal shows them, called with the literal its `this` (`functionKept`): its value's, of either
 * branch of a condition, the name's of `{ set }`, and what each `return` of a getter answers, which
 * the language reads as the member's value.
 */
function namedKept(member: ObjectLiteralElementLike): boolean {
  if (isGetAccessorDeclaration(member)) {
    const trap = trapNamed(member.name);
    return returnedBy(member).every((answer) =>
      branchValues(answer).every((value) => functionKept(value, trap)),
    );
  }
  if (!isPropertyAssignment(member) && !isShorthandPropertyAssignment(member)) {
    return true;
  }
  const trap = trapNamed(member.name);
  if (isShorthandPropertyAssignment(member)) {
    return !isIdentifier(member.name) || functionKept(member.name, trap);
  }
  return branchValues(member.initializer).every((value) => functionKept(value, trap));
}

/** Whether the functions of `literal` keep the members the language calls of it as it shows them (above). */
export function keepsMembers(literal: ObjectLiteralExpression): boolean {
  const known = KEPT.get(literal);
  if (known !== undefined) {
    return known;
  }
  const keeps = selfKept(literal) && literal.properties.every((member) => namedKept(member));
  KEPT.set(literal, keeps);
  return keeps;
}
