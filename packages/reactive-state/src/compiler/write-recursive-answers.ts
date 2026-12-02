import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isConditionalExpression,
  isFunctionDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isReturnStatement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import {
  framedQuietData,
  framedQuietInputs,
  framedQuietPrimitive,
} from './framed-native-evaluation.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';

/** The same source function can return a fresh shell whose members still carry an input. */
const FRESH_RECURSION = {
  shallow: new WeakMap<Node, boolean>(),
  deep: new WeakMap<Node, boolean>(),
};
const NO_NATIVE: ReadonlySet<string> = new Set();

/** A direct lexical call of the same function, with no receiver or optional access. */
export function callsSelf(call: CallExpression, fn: Node): boolean {
  const callee = unwrapped(call.expression);
  return (
    call.questionDotToken === undefined && isIdentifier(callee) && declaringOf(callee)?.own === fn
  );
}

/** Only an unchanged source function with a single return and no setup can prove fresh recursion. */
function fixedRecursiveAnswer(fn: Node): Expression | undefined {
  if (!isFunctionDeclaration(fn) || fn.name === undefined || fn.asteriskToken !== undefined)
    return undefined;
  if (fn.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword) === true) return undefined;
  if (
    fn.parameters.some(({ name, initializer }) => !isIdentifier(name) || initializer !== undefined)
  )
    return undefined;
  const statements = fn.body?.statements;
  const first = statements?.[0];
  return first !== undefined &&
    statements?.length === 1 &&
    isReturnStatement(first) &&
    assignedTo(fn).length === 0
    ? first.expression
    : undefined;
}

/** A condition or argument with no application evaluation on the way to the recursive return. */
function quietRecursiveOperand(expression: Expression): boolean {
  const at = unwrapped(expression);
  return isIdentifier(at) || framedQuietData(at);
}

/** Each possible terminal answer is fresh or primitive, even when recurrence forwards more inputs. */
function freshAnswerArms(fn: Node, start: Expression, deep: boolean): boolean {
  const pending = [start];
  let terminal = false;
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = unwrapped(each);
    if (isConditionalExpression(at)) {
      if (!quietRecursiveOperand(at.condition)) return false;
      pending.push(at.whenTrue, at.whenFalse);
    } else if (isCallExpression(at)) {
      if (!callsSelf(at, fn) || !at.arguments.every((argument) => quietRecursiveOperand(argument)))
        return false;
    } else {
      if (!freshTerminal(at, deep)) return false;
      terminal = true;
    }
  }
  return terminal;
}

/** A shallow literal shell may hold inputs, but a deep proof needs closed literal data. */
function freshTerminal(value: Expression, deep: boolean): boolean {
  if (isObjectLiteralExpression(value) || isArrayLiteralExpression(value))
    return deep ? framedQuietData(value) : framedQuietInputs([value], NO_NATIVE);
  return framedQuietPrimitive(value);
}

/** Read the fixed recursive result once in each mode, including a failed proof. */
export function freshRecursiveAnswers(fn: Node, deep: boolean): boolean {
  const cache = deep ? FRESH_RECURSION.deep : FRESH_RECURSION.shallow;
  const cached = cache.get(fn);
  if (cached !== undefined) return cached;
  const answer = fixedRecursiveAnswer(fn);
  const fresh = answer !== undefined && freshAnswerArms(fn, answer, deep);
  cache.set(fn, fresh);
  return fresh;
}
