import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  type MethodDeclaration,
  type NewExpression,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  type PropertyAssignment,
  type ShorthandPropertyAssignment,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { type Answering, parametersOf } from './answers.ts';
import { lentArguments } from './borrowed-paths.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { declaredOf, ownConstant, readsOf } from './declared-names.ts';
import {
  answering,
  branchOf,
  branchValues,
  keepsMembers,
  returnedBy,
  TRAPS,
} from './kept-members.ts';
import { standing } from './primitive-writes.ts';
import { memberName } from './write-member-names.ts';

/**
 * Where the code makes a proxy of the language's, and of what handler: `new Proxy(target, handler)`
 * and `Proxy.revocable(target, handler)`, borrowed too — `Proxy.revocable.call(undefined, target,
 * handler)` and its kin (`borrowed-paths.ts`). The language calls each trap of the handler as its
 * method, `this` the handler (`getter-answers.ts`), handing it the proxy's target first and, of
 * `get` and `set`, the proxy last, as a read or a write starts at it (`lent-values.ts`): a method or
 * a function of an object's literal the proxy is made of, written where it is made or the value of
 * a variable whose name it is handed, or one a getter of the literal answers. What a trap the
 * literal names rather than writes there — a function a name holds, another module's — does of
 * what it is handed is read where the proxy is made (`namedTrapsOf`). A handler's literal shows
 * every trap the handler holds, so that what a member read answers is its `get`'s
 * (`proxy-answers.ts`), where it is written there or a `const` of its module's own holds it that
 * the code reads nowhere but where proxies are made of it — and where its functions keep its
 * members as it shows them (`kept-members.ts`).
 */

/** A proxy's making: where, what it is handed — its target, its handler — and whether revocable. */
interface Making {
  readonly node: CallExpression | NewExpression;
  readonly target: Expression | undefined;
  readonly handler: Expression | undefined;
  readonly revocable: boolean;
}

/** A trap an object's literal shows: its literal, its name where the code shows one, its parameters. */
interface Trap {
  readonly literal: ObjectLiteralExpression;
  readonly name: string | undefined;
  readonly parameters: readonly ParameterDeclaration[];
}

/** Where `get` and `set` are handed their receiver, the proxy, past the target and the key. */
const RECEIVERS = { get: 2, set: 3 } as const;

/** The traps the language hands what code puts through a proxy, which the walk does not carry to them. */
const PUT: ReadonlySet<string> = new Set(['defineProperty', 'set', 'setPrototypeOf']);

/** A value a trap is handed (`trapHanded`): of what, by which keys. */
interface Handed {
  readonly value: Expression;
  readonly keys: readonly string[];
}

/** A trap a handler's literal names rather than writes there, and what the language hands it, by place. */
export interface NamedTrap {
  readonly callee: Expression;
  readonly handed: readonly (Handed & { readonly at: number })[];
}

/** The path the code writes `node` by, of the language's: `Proxy.revocable`. */
function pathOf(node: Expression): string | undefined {
  return globalPathOf(unwrapped(node))?.join('.');
}

/** What a borrowed `Proxy.revocable` is handed, as the code writes it; none of another call. */
function borrowedRevocable(call: CallExpression): readonly Expression[] | undefined {
  const lent = lentArguments(call);
  return lent?.global === 'Proxy.revocable' ? lent.given : undefined;
}

/** The proxy `node` makes (see above); none of another node. */
function makingOf(node: Node): Making | undefined {
  if (isNewExpression(node)) {
    const [target, handler] = listed(node.arguments ?? []);
    return pathOf(node.expression) === 'Proxy'
      ? { handler, node, revocable: false, target }
      : undefined;
  }
  if (!isCallExpression(node)) {
    return undefined;
  }
  const given =
    pathOf(node.expression) === 'Proxy.revocable' ? node.arguments : borrowedRevocable(node);
  if (given === undefined) {
    return undefined;
  }
  const [target, handler] = listed(given);
  return { handler, node, revocable: true, target };
}

/** What `given`, what a making is handed, hands by place: of a spread of an array's literal, its elements. */
function listed(given: readonly Expression[]): readonly Expression[] {
  const [first] = given;
  const spread =
    first !== undefined && isSpreadElement(first) ? unwrapped(first.expression) : undefined;
  return spread !== undefined && isArrayLiteralExpression(spread)
    ? [...spread.elements, ...given.slice(1)]
    : given;
}

/**
 * The making `node` is handed to as its handler: second among what it is handed — written there,
 * of a list it applies, or bound.
 */
function handedAsHandler(node: Node): Making | undefined {
  const at = branchOf(node);
  const list = at.parent;
  const call = isArrayLiteralExpression(list) ? list.parent : list;
  // Of a list spread into what the making is handed, `new Proxy(...[target, handler])`, the making.
  const spread = standing(list).parent;
  const spreadInto = isSpreadElement(spread) ? spread.parent : undefined;
  for (const each of [call, standing(call).parent, spreadInto]) {
    if (each === undefined) {
      continue;
    }
    const making = makingOf(each);
    const handler: Node | undefined = making?.handler;
    if (handler === at) {
      return making;
    }
  }
  return undefined;
}

/**
 * The makings a variable's name (`declaration`'s) is handed to as their handler, and whether the
 * code reads the name otherwise too (`readsOf`).
 */
function makingsOf(declaration: VariableDeclaration): {
  readonly made: readonly Making[];
  readonly otherwise: boolean;
} {
  const made: Making[] = [];
  let otherwise = false;
  for (const read of readsOf(declaration)) {
    const making = handedAsHandler(read);
    if (making === undefined) {
      otherwise = true;
    } else {
      made.push(making);
    }
  }
  return { made, otherwise };
}

/** The variable whose declaration gives it `literal`, where one does. */
function heldBy(literal: ObjectLiteralExpression): VariableDeclaration | undefined {
  // Of either branch of a condition too, `const handler = flag ? {} : { set(…) { … } }`.
  const at = branchOf(literal);
  const declaration = at.parent;
  return isExpression(at) && isVariableDeclaration(declaration) && declaration.initializer === at
    ? declaration
    : undefined;
}

/**
 * The makings `literal` is the handler of: handed where each is made, or by the name of a variable
 * it is the value of (`makingsOf`), whatever else reads the name.
 */
function proxiesOf(literal: ObjectLiteralExpression): readonly Making[] {
  const direct = handedAsHandler(literal);
  if (direct !== undefined) {
    return [direct];
  }
  const declaration = heldBy(literal);
  return declaration === undefined ? [] : makingsOf(declaration).made;
}

/** The variable a name (`at`) reads, where its declaration gives it an object's literal. */
function literalHeld(at: Expression):
  | {
      readonly declaration: VariableDeclaration;
      readonly literal: ObjectLiteralExpression;
    }
  | undefined {
  const declared = isIdentifier(at) ? declaredOf(at) : undefined;
  if (
    declared === undefined ||
    isFunctionDeclaration(declared) ||
    declared.initializer === undefined
  ) {
    return undefined;
  }
  const literal = unwrapped(declared.initializer);
  return isObjectLiteralExpression(literal) ? { declaration: declared, literal } : undefined;
}

/** Whether `at` reads the name `name`: none of no name. */
function readsName(at: Expression, name: string | undefined): boolean {
  const value = unwrapped(at);
  return name !== undefined && isIdentifier(value) && value.text === name;
}

/** The names of a trap's parameters, by the place the language hands each. */
type Names = readonly (string | undefined)[];

/**
 * Whether `call` forwards as the trap named `name` is called: `Reflect`'s function of that name,
 * handed each parameter at its own place and nothing else, `Reflect.set(t, k, v, r)`. The language's
 * parameters of a trap and of `Reflect`'s function of its name stand alike.
 */
function forwardCall(call: CallExpression, name: string, names: Names): boolean {
  return (
    pathOf(call.expression) === `Reflect.${name}` &&
    call.arguments.every((each, at) => readsName(each, names[at]))
  );
}

/** Whether `node` is the statement of a `set` trap's forward, `t[k] = v;`, whose answer goes nowhere. */
function forwardAssignment(node: Node, names: Names): boolean {
  const [target, key, value] = names;
  return (
    isBinaryExpression(node) &&
    node.operatorToken.kind === SyntaxKind.EqualsToken &&
    isExpressionStatement(node.parent) &&
    isElementAccessExpression(node.left) &&
    readsName(node.left.expression, target) &&
    readsName(node.left.argumentExpression, key) &&
    readsName(node.right, value)
  );
}

/**
 * Whether `read`, of a parameter of a trap (`name`), stands in a forward to the trap's target, which
 * does what the language would have done: of `Reflect`'s function (`forwardCall`), or, of `set`, a
 * statement that gives the target's member of its key the value (`forwardAssignment`).
 */
function inForward(read: Node, name: string, names: Names): boolean {
  const { parent } = standing(read);
  if (isCallExpression(parent)) {
    return forwardCall(parent, name, names);
  }
  return (
    name === 'set' &&
    (forwardAssignment(parent, names) ||
      (isElementAccessExpression(parent) && forwardAssignment(parent.parent, names)))
  );
}

/** Whether `parameter` is a name alone: no pattern, whose defaults run, no default, no rest. */
function plainly(parameter: ParameterDeclaration): boolean {
  return (
    isIdentifier(parameter.name) &&
    parameter.initializer === undefined &&
    parameter.dotDotDotToken === undefined
  );
}

/**
 * Whether `fn`, a trap named `name`, does no more of what it is handed than hand it on to its target:
 * every parameter a name alone (`plainly`), each read nowhere but in a forward (`inForward`), so
 * that none is given another value or goes elsewhere, and no read of its `arguments`. A name the
 * body gives again counts as read.
 */
function forwards(fn: Node, name: string): boolean {
  const parameters = parametersOf(fn as Answering);
  if (parameters.some((each) => !plainly(each))) {
    return false;
  }
  const names = parameters.map((each) => (each.name as Identifier).text);
  let onward = true;
  const visit = (node: Node): void => {
    if (isIdentifier(node) && node.text === 'arguments') {
      onward = false;
    }
    if (isIdentifier(node) && names.includes(node.text) && !inForward(node, name, names)) {
      onward = false;
    }
    node.forEachChild(visit);
  };
  (fn as { readonly body?: Node }).body?.forEachChild(visit);
  return onward;
}

/** Whether `read`, of a rest of a `get` trap, is spread whole into `Reflect.get(...given)`. */
function spreadOnward(read: Node): boolean {
  const { parent } = read;
  const call = isSpreadElement(parent) ? parent.parent : undefined;
  return (
    call !== undefined &&
    isCallExpression(call) &&
    call.arguments.length === 1 &&
    pathOf(call.expression) === 'Reflect.get'
  );
}

/**
 * Whether `fn`, a `get` trap, does no more of its receiver than hand it on: every parameter a name
 * of no default, the receiver read nowhere but in a forward (`inForward`), or a rest that holds it
 * read nowhere but spread into one (`spreadOnward`); and no read of its `arguments`.
 */
function keepsReceiver(fn: Node): boolean {
  const parameters = parametersOf(fn as Answering);
  // A rest past the receiver's place holds nothing of it.
  const rest = parameters
    .slice(0, RECEIVERS.get + 1)
    .find((each) => each.dotDotDotToken !== undefined);
  const held = rest ?? parameters[RECEIVERS.get];
  // A pattern's defaults and a parameter's run before the body, and may read what stands before.
  if (parameters.some((each) => !isIdentifier(each.name) || each.initializer !== undefined)) {
    return false;
  }
  const name = held === undefined ? undefined : (held.name as Identifier).text;
  const names = parameters.map((each) => (isIdentifier(each.name) ? each.name.text : undefined));
  let kept = true;
  const visit = (node: Node): void => {
    if (isIdentifier(node) && node.text === 'arguments') {
      kept = false;
    }
    if (isIdentifier(node) && node.text === name) {
      kept &&= rest === undefined ? inForward(node, 'get', names) : spreadOnward(node);
    }
    node.forEachChild(visit);
  };
  (fn as { readonly body?: Node }).body?.forEachChild(visit);
  return kept;
}

/**
 * Whether a proxy made of `handler` does no more of what code puts through it than the language
 * does: a handler the code shows (`handlerLiteralOf`), of no prototype, whose traps of `PUT` it
 * writes there, and each forwards what it is handed (`forwards`), and whose `get`, written there,
 * does nothing of its receiver (`keepsReceiver`), which `Reflect.get(proxy, key, box)` hands it. What
 * such a trap does of them, the walk does not read.
 */
export function handlerForwards(handler: Expression | undefined): boolean {
  if (handler === undefined) {
    return true;
  }
  const literal = handlerLiteralOf(handler);
  return (
    literal?.properties.every((member) => {
      const name = isSpreadAssignment(member) ? undefined : memberName(member.name);
      // A prototype's traps are the handler's too, and shown nowhere here.
      if (name === undefined || name === '__proto__') {
        return false;
      }
      if (name !== 'get' && !PUT.has(name)) {
        return true;
      }
      const fn = isPropertyAssignment(member) ? unwrapped(member.initializer) : member;
      // `{ set: Reflect.set }` is the language's own.
      if (isPropertyAssignment(member) && pathOf(member.initializer) === `Reflect.${name}`) {
        return true;
      }
      const written = isMethodDeclaration(fn) || isArrowFunction(fn) || isFunctionExpression(fn);
      return written && (name === 'get' ? keepsReceiver(fn) : forwards(fn, name));
    }) === true
  );
}

/**
 * The literal of the handler a proxy is made of (`handler`), where it shows every trap the handler
 * holds (see above): written there, or held by a `const` of its module's own the code reads nowhere
 * but where proxies are made of it — either way, one whose functions keep its members
 * (`keepsMembers`); none of another.
 */
export function handlerLiteralOf(
  handler: Expression | undefined,
): ObjectLiteralExpression | undefined {
  const at = handler === undefined ? undefined : unwrapped(handler);
  if (at === undefined) {
    return undefined;
  }
  if (isObjectLiteralExpression(at)) {
    return keepsMembers(at) ? at : undefined;
  }
  const held = literalHeld(at);
  return held !== undefined &&
    ownConstant(held.declaration) &&
    !makingsOf(held.declaration).otherwise &&
    keepsMembers(held.literal)
    ? held.literal
    : undefined;
}

/**
 * The member of an object's literal `at` stands as the value of: one it is given, `{ set: write }`,
 * `{ set }`, or what a getter answers, which the language reads as the member of the getter's name —
 * of either branch of a condition too.
 */
function memberHolding(at: Node): Pick<Trap, 'literal' | 'name'> | undefined {
  const member = branchOf(at).parent;
  if (
    (isPropertyAssignment(member) || isShorthandPropertyAssignment(member)) &&
    isObjectLiteralExpression(member.parent)
  ) {
    return { literal: member.parent, name: memberName(member.name) };
  }
  const getter = isReturnStatement(member) ? answering(member) : undefined;
  return getter !== undefined &&
    isGetAccessorDeclaration(getter) &&
    isObjectLiteralExpression(getter.parent)
    ? { literal: getter.parent, name: memberName(getter.name) }
    : undefined;
}

/**
 * The trap `fn` may be: a method of an object's literal, or a function a member of one holds
 * (`memberHolding`).
 */
function trapOf(fn: Node): Trap | undefined {
  if (isMethodDeclaration(fn)) {
    return isObjectLiteralExpression(fn.parent)
      ? { literal: fn.parent, name: memberName(fn.name), parameters: fn.parameters }
      : undefined;
  }
  if (!isArrowFunction(fn) && !isFunctionExpression(fn)) {
    return undefined;
  }
  const held = memberHolding(fn);
  return held === undefined ? undefined : { ...held, parameters: fn.parameters };
}

/** The place the language hands `parameter` of a trap's (`parameters`) at: TypeScript's `this` takes none. */
function placeIn(
  parameters: readonly ParameterDeclaration[],
  parameter: ParameterDeclaration,
): number {
  const at = parameters.indexOf(parameter);
  const [first] = parameters;
  return first !== undefined && isIdentifier(first.name) && first.name.text === 'this'
    ? at - 1
    : at;
}

/** Where the language hands a trap named `name` its receiver: `get`'s and `set`'s last; none of another. */
function receiverAt(name: string | undefined): number | undefined {
  if (name === 'get') {
    return RECEIVERS.get;
  }
  return name === 'set' ? RECEIVERS.set : undefined;
}

/** Whether `member`, of an object's literal, is a trap of a handler a proxy is made of. */
export function trapsFor(
  member: MethodDeclaration | PropertyAssignment | ShorthandPropertyAssignment,
): boolean {
  const { parent } = member;
  const name = memberName(member.name);
  return (
    name !== undefined &&
    TRAPS.has(name) &&
    isObjectLiteralExpression(parent) &&
    proxiesOf(parent).length > 0
  );
}

/**
 * What `parameter` of a trap of a proxy's handler is handed (see above): the target of each proxy
 * made of the handler, of the first; the proxy, of the last of `get`'s and `set`'s, their receiver —
 * of `Proxy.revocable`'s, its `proxy`; nothing of another, the key, a value written, a call's
 * arguments. `undefined` of a parameter of no such trap.
 */
export function trapHanded(parameter: ParameterDeclaration): readonly Handed[] | undefined {
  const trap = trapOf(parameter.parent);
  const named = trap?.name !== undefined && TRAPS.has(trap.name);
  const made = trap === undefined || !named ? [] : proxiesOf(trap.literal);
  if (trap === undefined || made.length === 0) {
    return undefined;
  }
  const place = placeIn(trap.parameters, parameter);
  const receiving = place === receiverAt(trap.name);
  return made.flatMap((proxy): readonly Handed[] => {
    if (place === 0) {
      return proxy.target === undefined ? [] : [{ keys: [], value: proxy.target }];
    }
    return receiving ? [proxyReceiver(proxy)] : [];
  });
}

/**
 * Whether `parameter` is a trap's receiver and nothing else (`receiverAt`): of a handler handed where
 * a proxy is made, or held by a name the code reads nowhere but there — a call of a trap by its name
 * hands it anything.
 */
export function trapReceives(parameter: ParameterDeclaration): boolean {
  const trap = trapOf(parameter.parent);
  if (trap === undefined || placeIn(trap.parameters, parameter) !== receiverAt(trap.name)) {
    return false;
  }
  if (handedAsHandler(trap.literal) !== undefined) {
    return true;
  }
  const declaration = heldBy(trap.literal);
  const makings = declaration === undefined ? undefined : makingsOf(declaration);
  return makings !== undefined && makings.made.length > 0 && !makings.otherwise;
}

/**
 * The objects' literals `handler` may be: written there, or the value a variable's declaration
 * gives it, of either branch of a condition too.
 */
function literalsOf(handler: Expression): readonly ObjectLiteralExpression[] {
  return branchValues(handler).flatMap((at) => {
    if (isObjectLiteralExpression(at)) {
      return [at];
    }
    const held = isIdentifier(at) ? declaredOf(at) : undefined;
    const given = held === undefined || isFunctionDeclaration(held) ? undefined : held.initializer;
    return given === undefined
      ? []
      : branchValues(given).filter((each) => isObjectLiteralExpression(each));
  });
}

/** A receiver is the proxy itself, selected from the revocable result when necessary. */
function proxyReceiver(making: Making): Handed {
  return { keys: making.revocable ? ['proxy'] : [], value: making.node };
}

/** The actual target and receiver for a named trap, in runtime argument order. */
function handedBy(making: Making, name: string): NamedTrap['handed'] {
  const { target } = making;
  const receiver = receiverAt(name);
  return [
    ...(target === undefined ? [] : [{ at: 0, keys: [], value: target }]),
    ...(receiver === undefined ? [] : [{ at: receiver, ...proxyReceiver(making) }]),
  ];
}

/**
 * The functions `member` of a handler's literal gives its name: its value, of `{ get }` the name's,
 * and of a getter, what it answers.
 */
function calleesOf(member: ObjectLiteralElementLike): readonly Expression[] {
  if (isPropertyAssignment(member)) {
    return [member.initializer];
  }
  if (isShorthandPropertyAssignment(member)) {
    return isIdentifier(member.name) ? [member.name] : [];
  }
  return isGetAccessorDeclaration(member) ? returnedBy(member) : [];
}

/**
 * The traps the handler's literal a proxy `node` makes names rather than writes there —
 * `{ set: write }`, `{ set: helpers.write }`, `{ get }`, `get set() { return write; }`, written there
 * or the value of a variable, of either branch of a condition too — and what the language hands each
 * (see above): none of a trap written
 * there, which is read where its parameters are (`trapHanded`), nor of a handler the code does not
 * show as a literal.
 */
export function namedTrapsOf(node: Node): readonly NamedTrap[] {
  const making = makingOf(node);
  if (making?.handler === undefined) {
    return [];
  }
  const members = literalsOf(making.handler).flatMap((literal) => literal.properties);
  return members.flatMap((member): readonly NamedTrap[] => {
    const name = isSpreadAssignment(member) ? undefined : memberName(member.name);
    if (name === undefined || !TRAPS.has(name)) {
      return [];
    }
    return calleesOf(member).flatMap((callee): readonly NamedTrap[] => {
      const fn = unwrapped(callee);
      return isArrowFunction(fn) || isFunctionExpression(fn)
        ? []
        : [{ callee, handed: handedBy(making, name) }];
    });
  });
}
