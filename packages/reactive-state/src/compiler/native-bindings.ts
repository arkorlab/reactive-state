import {
  isClassStaticBlockDeclaration,
  isNumericLiteral,
  isComputedPropertyName,
  type CallExpression,
  isObjectBindingPattern,
  isBindingElement,
  type ClassElement,
  type ClassLikeDeclaration,
  type Expression,
  type Identifier,
  isSpreadElement,
  isShorthandPropertyAssignment,
  isPropertyAssignment,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isDecorator,
  isElementAccessExpression,
  isExpression,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isHeritageClause,
  isIdentifier,
  isMetaProperty,
  isNewExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isSourceFile,
  isTypeOfExpression,
  isVariableDeclaration,
  type Node,
  type PropertyName,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { globalPathOf, isTakenApart, KEY_READERS, patternKey, useOf } from './code-globals.ts';
import { keptConstant } from './decode-reads.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedKeyNames } from './framed-keys.ts';
import { isConstructible } from './instance-fields.ts';
import { chainWritten } from './member-writes.ts';
import { receiverRead } from './middleware-this.ts';
import { nativeBindInSight } from './native-bind-sight.ts';
import { isTypeOnly } from './scope.ts';
import { declaringOf, type Keys } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';
import { staticMembersGiven } from './write-members.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

/**
 * Whether a `.bind` a construction's target is made by is the native `Function.prototype.bind`
 * (`constructions.ts`), read by an allow-list: every layer of the chain — the class or the
 * function the innermost `.bind` is read off, each class its `extends` reaches, and each function a
 * native `.bind` made of them — is a binding of the module's own the module keeps to itself
 * (`closedBinding`): a class, a function declaration or a `const`, exported by nothing, read only
 * where nothing can give it a `bind` — a `.bind` read off it, a `new` of it, a `const` given it, a
 * class it is the base of, `instanceof`, `typeof`, a type, a member read off it that nothing writes
 * and no call takes it for `this` of. Then no other module, and no parameter, can give it a `bind`;
 * of its own code, a class has none: no static member gives it one, and its static code reads its
 * `this` and its `super` only as such a member read (`givesClassBind`). A module that reaches a
 * constructor through `new.target` or `.constructor` keeps none to itself; and none is native but
 * where no module of the whole program in sight may write `Function.prototype` or its `bind`
 * (`native-bind-sight.ts`).
 */

/** What a module reads by each name, and whether it reaches a constructor through what it makes. */
interface Reading {
  readonly names: ReadonlyMap<string, readonly Identifier[]>;
  readonly reached: boolean;
}

/** Each module's names and reach, read once. */
const READINGS = new WeakMap<SourceFile, Reading>();

/** Each binding's answer of `closedBinding`, read once. */
const CLOSED = new WeakMap<Node, boolean>();

/** The declaration a name reads: a variable's, a function's or a class's of the module. */
function bindingOf(name: Identifier): Node | undefined {
  const declared = declaringOf(name);
  return declared?.variable ?? declared?.own;
}

/**
 * Whether the key `key` reads a member by may be `constructor`: of that name, or one the compile
 * cannot read — none of the names it reads, a literal, a `const` of one, a union of literals
 * (`framedKeyNames`).
 */
function constructorKey(key: Expression): boolean {
  const names = framedKeyNames(key);
  return names === undefined || names.includes('constructor');
}

/**
 * Whether the key a pattern takes a member apart by may be `constructor`: as written, a number's
 * none; of a computed key, as `constructorKey` reads it.
 */
function patternTakesConstructor(node: Node): boolean {
  const name = isBindingElement(node)
    ? (node.propertyName ?? node.name)
    : (node as { readonly name?: Node }).name;
  if (name !== undefined && isComputedPropertyName(name)) return constructorKey(name.expression);
  if (name !== undefined && isNumericLiteral(name)) return false;
  const key = patternKey(node);
  return key === undefined || key === 'constructor';
}

/** Whether `node` takes a member apart by its key: of an object's binding or assignment pattern. */
function takesApart(node: Node): boolean {
  if (isBindingElement(node)) return isObjectBindingPattern(node.parent);
  return (
    (isPropertyAssignment(node) || isShorthandPropertyAssignment(node)) && isTakenApart(node.parent)
  );
}

/**
 * Whether a native read of a member by a key, `Reflect.get(value, key)`, may read `constructor`.
 */
function keyReads(call: CallExpression): boolean {
  const callee = unwrapped(call.expression);
  const path = globalPathOf(callee)?.join('.');
  if (path === undefined) return false;
  if (KEY_READERS.has(path)) {
    const [, key] = call.arguments;
    return key === undefined || isSpreadElement(key) || constructorKey(key);
  }
  const target = path === 'Reflect.apply' ? call.arguments[0] : undefined;
  const name =
    target === undefined
      ? path.replace(/\.(?:call|apply)$/u, '')
      : globalPathOf(unwrapped(target))?.join('.');
  if (name === undefined || !KEY_READERS.has(name)) return false;
  const key = nativePairArguments(call, KEY_READERS)?.[1];
  return key === undefined || constructorKey(key);
}

/**
 * Whether `node` reaches a constructor through what it makes: `new.target`, `.constructor`, or a
 * member read by a key that may be `constructor` (`constructorKey`) — of an element, `value[key]`,
 * of a pattern that takes it apart, `const { constructor } = value`, `({ [key]: made } = value)`,
 * and of a native read by a key, `Reflect.get(value, key)`.
 */
function reaches(node: Node): boolean {
  if (isMetaProperty(node)) return node.keywordToken === SyntaxKind.NewKeyword;
  if (isPropertyAccessExpression(node)) return node.name.text === 'constructor';
  if (isElementAccessExpression(node)) return constructorKey(node.argumentExpression);
  if (takesApart(node)) return patternTakesConstructor(node);
  return isCallExpression(node) && keyReads(node);
}

/** The names `sourceFile` reads, by their text, and whether it reaches a constructor. */
function readingOf(sourceFile: SourceFile): Reading {
  const known = READINGS.get(sourceFile);
  if (known !== undefined) return known;
  const names = new Map<string, Identifier[]>();
  let reached = false;
  const visit = (node: Node): void => {
    if (isIdentifier(node)) {
      const prior = names.get(node.text);
      if (prior === undefined) names.set(node.text, [node]);
      else prior.push(node);
    } else if (!reached && reaches(node)) reached = true;
    node.forEachChild(visit);
  };
  visit(sourceFile);
  const reading: Reading = { names, reached };
  READINGS.set(sourceFile, reading);
  return reading;
}

/**
 * The name of a binding the module declares, exported by no modifier: a class, a function, a
 * `const`.
 */
function ownName(declaration: Node): Identifier | undefined {
  if (isVariableDeclaration(declaration))
    return keptConstant(declaration) && isIdentifier(declaration.name)
      ? declaration.name
      : undefined;
  if (!isClassDeclaration(declaration) && !isFunctionDeclaration(declaration)) return undefined;
  const exported = declaration.modifiers?.some(
    (modifier) =>
      modifier.kind === SyntaxKind.ExportKeyword || modifier.kind === SyntaxKind.DefaultKeyword,
  );
  return exported === true ? undefined : declaration.name;
}

/** Whether `node` stands in a type: no value the code reads. */
function typed(node: Node): boolean {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) if (isTypeOnly(at)) return true;
  return false;
}

/**
 * Whether a member read off a binding gives it nothing: no write of it, nor of any member read on
 * from it — `Layer.bind.__proto__.bind = f` gives every function a `bind`, `Layer.prototype.x = f`
 * its instances what the reader follows not (`chainWritten`) — and no call of it but a `.bind`'s,
 * which takes the binding for `this` and gives it nothing.
 */
function memberRead(member: Node): boolean {
  const key = frameMemberName(member);
  // What the binding's own prototype is — a class's base — is no member of it, but another layer.
  if (key === '__proto__' || chainWritten(member)) return false;
  const { at, parent } = useOf(member);
  return !isCallExpression(parent) || parent.expression !== at || key === 'bind';
}

/** Whether the read `name` of a binding stands where nothing can give the binding a `bind`. */
function admitted(name: Identifier, visiting: Set<Node>): boolean {
  if (typed(name)) return true;
  const { at, parent } = useOf(name);
  if (isNewExpression(parent)) return parent.expression === at;
  if (isTypeOfExpression(parent)) return true;
  if (isBinaryExpression(parent))
    return parent.operatorToken.kind === SyntaxKind.InstanceOfKeyword && parent.right === at;
  // A `const` given it alone keeps it to itself where that `const` does.
  if (isVariableDeclaration(parent))
    return isExpression(at) && parent.initializer === at && closedBinding(parent, visiting);
  if (isExpressionWithTypeArguments(parent))
    return isHeritageClause(parent.parent) && parent.parent.token === SyntaxKind.ExtendsKeyword;
  if (isPropertyAccessExpression(parent) || isElementAccessExpression(parent))
    return parent.expression === at && memberRead(parent);
  return false;
}

/**
 * Whether `declaration` is a binding of the module's own that the module keeps to itself: a class,
 * a function declaration or a `const`, exported by nothing, each read of which is admitted
 * (`admitted`); none of a module that reaches a constructor through what it makes.
 */
function closedBinding(declaration: Node, visiting = new Set<Node>()): boolean {
  if (visiting.has(declaration)) return true;
  const known = CLOSED.get(declaration);
  if (known !== undefined) return known;
  visiting.add(declaration);
  const name = ownName(declaration);
  const reading = name === undefined ? undefined : readingOf(name.getSourceFile());
  const closed =
    name !== undefined &&
    reading !== undefined &&
    !reading.reached &&
    (reading.names.get(name.text) ?? []).every(
      (each) => each === name || bindingOf(each) !== declaration || admitted(each, visiting),
    );
  CLOSED.set(declaration, closed);
  return closed;
}

/** Whether a member's keys may name `bind`: none, the key itself, or one the code computes. */
function namesBind(path: Keys): boolean {
  return path.length === 0 || path[0] === undefined || path[0] === 'bind';
}

/** Whether a static member of a class may be named `bind`: of that name, or of one computed. */
function staticBindMember(member: ClassElement): boolean {
  const { modifiers, name } = member as {
    readonly modifiers?: readonly Node[];
    readonly name?: PropertyName;
  };
  if (modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) !== true)
    return false;
  if (name === undefined || isPrivateIdentifier(name)) return false;
  const named = memberName(name);
  return named === undefined || named === 'bind';
}

/**
 * Whether a class or a function written as a value reads its own inner name, `class B { … B … }`:
 * a name no allow-list follows, by which its own code may give it anything.
 */
function innerNameRead(value: Node): boolean {
  if (!isClassExpression(value) && !isFunctionExpression(value)) return false;
  const { name } = value;
  if (name === undefined) return false;
  let read = false;
  const visit = (node: Node): void => {
    if (node !== name && isIdentifier(node) && node.text === name.text) read = true;
    else if (!read) node.forEachChild(visit);
  };
  value.forEachChild(visit);
  return read;
}

/** The binding that holds a class or a function: its own declaration, or the `const` given it. */
function holderOf(value: Node): Node | undefined {
  if (isClassDeclaration(value) || isFunctionDeclaration(value)) return value;
  if (!isClassExpression(value) && !isFunctionExpression(value)) return undefined;
  const { at, parent } = useOf(value);
  return isVariableDeclaration(parent) && isExpression(at) && parent.initializer === at
    ? parent
    : undefined;
}

/**
 * Whether what the `extends` of `declared` names has no `bind` but the native one: none where it is
 * no name, or a name of what the compile does not resolve to classes alone.
 */
function nativeBase(declared: ClassLikeDeclaration, visiting: Set<Node>): boolean {
  const clause = declared.heritageClauses?.find((each) => each.token === SyntaxKind.ExtendsKeyword);
  const [base] = clause?.types ?? [];
  if (base === undefined) return true;
  if (!isExpressionWithTypeArguments(base)) return false;
  const name = unwrapped(base.expression);
  if (!isIdentifier(name)) return false;
  const binding = bindingOf(name);
  if (binding === undefined || !closedBinding(binding)) return false;
  const { values, unresolved } = candidatesOf(name);
  return (
    !unresolved &&
    values.length > 0 &&
    values.every(
      (each) =>
        (isClassDeclaration(each) || isClassExpression(each)) && nativeValue(each, visiting),
    )
  );
}

/**
 * Whether a decorator stands within the class `value` — of the class, of a member, of a parameter,
 * or within either: a decorator is handed the class, its prototype or a member of either, and an
 * initializer it adds runs with either for `this`; one of the class's may answer another class.
 */
function decorated(value: Node): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found) return;
    found = isDecorator(node);
    if (!found) node.forEachChild(visit);
  };
  value.forEachChild(visit);
  return found;
}

/**
 * Whether the class or the function `value` has no `bind` but the native one: a binding the module
 * keeps to itself, where it is held by one; no decorator, no static member, nor static code gives a
 * class one, and each class its `extends` reaches is such a class.
 */
function nativeValue(value: Node, visiting: Set<Node>): boolean {
  if (visiting.has(value)) return true;
  visiting.add(value);
  const holder = holderOf(value);
  if (holder !== undefined && !closedBinding(holder)) return false;
  if (innerNameRead(value)) return false;
  if (!isClassDeclaration(value) && !isClassExpression(value)) return isConstructible(value);
  if (decorated(value)) return false;
  if (value.members.some((member) => staticBindMember(member))) return false;
  if (staticMembersGiven(value).some(({ path }) => namesBind(path))) return false;
  if (value.members.some((member) => staticCode(member) && staticBindWrite(member))) return false;
  return nativeBase(value, visiting);
}

/** Whether `member` is a class's static code: a static block, method, accessor or initializer. */
function staticCode(member: ClassElement): boolean {
  if (isClassStaticBlockDeclaration(member)) return true;
  const { modifiers } = member as { readonly modifiers?: readonly Node[] };
  return modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true;
}

/**
 * Whether static code's `this` or `super`, `receiver`, may give its class a `bind`: anything but
 * the receiver of a member read of a key the compile reads, other than `bind`, as a binding's read
 * is admitted (`memberRead`) — nothing writes it, no call takes the class for `this` of it, no
 * `__proto__` — so an alias, a store, an answer, a hand-off, a spread, a member's write.
 */
function givesClassBind(receiver: Node): boolean {
  const { at, parent } = useOf(receiver);
  if (
    (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
    parent.expression !== at
  )
    return true;
  const key = frameMemberName(parent);
  return key === undefined || key === 'bind' || !memberRead(parent);
}

/**
 * Whether static code may give the class a `bind` of its own, by its `this` or its `super`
 * (`givesClassBind`): of what it runs — not its computed name nor a decorator, which the code
 * around the class reads — and of no function or class within it of a `this` of its own, but what
 * their decorators, computed names and `extends` read (`receiverRead`).
 */
function staticBindWrite(member: ClassElement): boolean {
  let found = false;
  member.forEachChild((part) => {
    if (found || isDecorator(part) || isComputedPropertyName(part)) return;
    found = receiverRead(part, givesClassBind) !== undefined;
  });
  return found;
}

/**
 * Whether a name a `.bind` is read off is a binding the module keeps to itself (`closedBinding`).
 */
export function closedName(name: Identifier): boolean {
  const binding = bindingOf(name);
  return binding !== undefined && closedBinding(binding);
}

/**
 * Whether a `.bind` of `value`, read through `names`, is the native one: of a program in sight that
 * keeps `Function.prototype.bind` native (`nativeBindInSight`), of classes or functions the compile
 * resolves, each with no `bind` but the native one (`nativeValue`), read through names each kept to
 * itself (`closedName`).
 */
export function nativeBinding(value: Expression, names: readonly Identifier[]): boolean {
  if (!nativeBindInSight(value)) return false;
  const { values, unresolved } = candidatesOf(value);
  if (unresolved || values.length === 0 || values.some((each) => !isConstructible(each)))
    return false;
  if (names.some((name) => !closedName(name))) return false;
  return values.every((each) => nativeValue(each, new Set()));
}
