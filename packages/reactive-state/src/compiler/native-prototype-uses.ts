import {
  type CallExpression,
  type Expression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isCaseClause,
  isClassStaticBlockDeclaration,
  isConditionalExpression,
  isConstructorDeclaration,
  isDoStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isIfStatement,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isSetAccessorDeclaration,
  isSourceFile,
  isSpreadElement,
  isSwitchStatement,
  isWhileStatement,
  type Node,
  NodeFlags,
  type ParameterDeclaration,
  type PropertyName,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';

/**
 * Uses of what may stand for a prototype, a constructor or a native that reads a key it is given
 * that run nothing of it and write nothing on it, which `native-prototype-writes.ts` does not count
 * as reaching what arrays inherit: a test of it, which converts nothing; the natives that read
 * what they are handed second alone; a proxy's trap that hands `Reflect`'s function of its name
 * what the language hands the trap, whose key is the one the proxy is read by — judged where the
 * proxy is read; and what `declare` declares alone, `declare global { … }`, which runs nothing.
 */

/**
 * The natives that read what they are handed second alone, and whether only where what they are
 * handed first is `this`: `Error.captureStackTrace` cuts a stack's frames at that function, which it
 * neither calls nor reads a member of; `setPrototypeOf` writes the prototype of what it is handed
 * first — of `this`, what a constructor makes — and nothing of the prototype it is handed.
 */
const READ_SECOND: ReadonlyMap<string, boolean> = new Map([
  ['Error.captureStackTrace', false],
  ['Object.setPrototypeOf', true],
  ['Reflect.setPrototypeOf', true],
]);

/**
 * Whether `declare` declares `node` alone — `declare global { var prisma: Client | undefined }`,
 * whose name reads no global object — which runs nothing.
 */
export function ambient(node: Node): boolean {
  // eslint-disable-next-line no-bitwise -- TypeScript says `declare` in these flags alone.
  return (node.flags & NodeFlags.Ambient) !== 0;
}

/** A trap an object's literal writes: its name, and the parameters the language hands it, by place. */
interface Trap {
  readonly name: string;
  readonly parameters: readonly ParameterDeclaration[];
}

/**
 * Whether `at`, which `parent` holds, is tested so that nothing runs on it: matched by a `switch`,
 * which compares as `===` does, or tested for truth, which converts nothing — the condition of an
 * `if`, a loop or `?:`, negated, or the left of `&&`, whose answer it is only where it is falsy,
 * as no object is.
 */
export function testedOnly(parent: Node, at: Node): boolean {
  if (isSwitchStatement(parent) || isCaseClause(parent)) return parent.expression === at;
  if (isIfStatement(parent) || isWhileStatement(parent) || isDoStatement(parent))
    return parent.expression === at;
  if (isConditionalExpression(parent) || isForStatement(parent))
    return parent.condition === (at as Expression);
  if (isPrefixUnaryExpression(parent)) return parent.operator === SyntaxKind.ExclamationToken;
  return (
    isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken &&
    parent.left === at
  );
}

/**
 * Whether `at`, which `parent` holds, is what a native that reads what it is handed second alone
 * (`READ_SECOND`) is handed second: `Object.setPrototypeOf(this, AppError.prototype)`,
 * `Error.captureStackTrace(this, this.constructor)`.
 */
export function readAlone(parent: Node, at: Node): boolean {
  if (!isCallExpression(parent) || parent.arguments[1] !== (at as Expression)) return false;
  const ofThis = READ_SECOND.get(globalPathOf(unwrapped(parent.expression))?.join('.') ?? '');
  const [first] = parent.arguments;
  return (
    ofThis === false ||
    (ofThis === true && first !== undefined && unwrapped(first).kind === SyntaxKind.ThisKeyword)
  );
}

/**
 * Whether `call`, of `Reflect`'s function that `path` names (`Reflect.get`), hands it what the
 * language hands the trap of that name it stands in (`trapAround`), each at its own place —
 * `get(t, k, r) { return Reflect.get(t, k, r); }` — or the rest that holds all of it,
 * `get(...given) { return Reflect.get(...given); }`: each a name of no default the trap gives no
 * other value.
 */
export function forwardsTrap(call: CallExpression, path: readonly string[] | undefined): boolean {
  const trap = trapAround(call);
  if (trap === undefined || trap.name !== reflectName(path)) return false;
  const given = call.arguments;
  const [first] = given;
  if (first !== undefined && isSpreadElement(first)) {
    const [rest] = trap.parameters;
    return (
      given.length === 1 &&
      trap.parameters.length === 1 &&
      rest?.dotDotDotToken !== undefined &&
      handsOn(first.expression, rest)
    );
  }
  return (
    given.length >= 2 &&
    given.every((each, at) => {
      const parameter = trap.parameters[at];
      return (
        parameter !== undefined &&
        parameter.dotDotDotToken === undefined &&
        handsOn(each, parameter)
      );
    })
  );
}

/**
 * Whether `reader`, `Reflect`'s function that `path` names, is written as the trap of its name of
 * an object's literal, `{ get: Reflect.get }`: the language hands it what it hands the trap.
 */
export function trapOfItsName(reader: Node, path: readonly string[] | undefined): boolean {
  const name = reflectName(path);
  const { at, parent } = useOf(reader);
  return (
    name !== undefined &&
    isPropertyAssignment(parent) &&
    parent.initializer === at &&
    isObjectLiteralExpression(parent.parent) &&
    memberName(parent.name) === name
  );
}

/** The name of `Reflect`'s function `path` names, `get` of `Reflect.get`; none of another. */
function reflectName(path: readonly string[] | undefined): string | undefined {
  const [root, name, ...more] = path ?? [];
  return root === 'Reflect' && more.length === 0 ? name : undefined;
}

/**
 * The trap `node` stands in: the function nearest around it, where it is a method of an object's
 * literal, or a function the literal's member of a name holds, `{ get: (t, k) => … }`; none of
 * another function, nor outside any.
 */
function trapAround(node: Node): Trap | undefined {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (isMethodDeclaration(at))
      return isObjectLiteralExpression(at.parent) ? trapOf(at.name, at.parameters) : undefined;
    if (isArrowFunction(at) || isFunctionExpression(at)) {
      const { at: value, parent } = useOf(at);
      return isPropertyAssignment(parent) &&
        parent.initializer === value &&
        isObjectLiteralExpression(parent.parent)
        ? trapOf(parent.name, at.parameters)
        : undefined;
    }
    if (otherFunction(at)) return undefined;
  }
  return undefined;
}

/** Whether `at` is a function no object's literal writes as a trap: a declaration, a class's own. */
function otherFunction(at: Node): boolean {
  return (
    isFunctionDeclaration(at) ||
    isConstructorDeclaration(at) ||
    isGetAccessorDeclaration(at) ||
    isSetAccessorDeclaration(at) ||
    isClassStaticBlockDeclaration(at)
  );
}

/** The trap a member written under `name` is, of `parameters` past a `this` it is typed of. */
function trapOf(name: PropertyName, parameters: readonly ParameterDeclaration[]): Trap | undefined {
  const key = memberName(name);
  const [first, ...rest] = parameters;
  const typedThis = first !== undefined && isIdentifier(first.name) && first.name.text === 'this';
  return key === undefined ? undefined : { name: key, parameters: typedThis ? rest : parameters };
}

/** Whether `value` reads `parameter` as the trap is handed it: a name of no default, given no other. */
function handsOn(value: Expression, parameter: ParameterDeclaration): boolean {
  const read = unwrapped(value);
  return (
    isIdentifier(read) &&
    isIdentifier(parameter.name) &&
    parameter.initializer === undefined &&
    declaringOf(read)?.variable === parameter &&
    assignedTo(parameter).length === 0
  );
}
