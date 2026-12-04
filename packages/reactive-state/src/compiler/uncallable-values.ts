import {
  type BinaryExpression,
  type BindingElement,
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isArrayLiteralExpression,
  isAsExpression,
  isAwaitExpression,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isConditionalExpression,
  isConstructorDeclaration,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isIfStatement,
  isMethodDeclaration,
  isNoSubstitutionTemplateLiteral,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isReturnStatement,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isStringLiteral,
  isThrowStatement,
  isTypeAssertion,
  isTypeLiteralNode,
  isVoidExpression,
  type Node,
  type ParameterDeclaration,
  type Statement,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { returnsNothing, returnsOf } from './getter-answers.ts';
import { admitsNone, memberAdmitsNone } from './none-types.ts';
import { calleeBodies } from './returned-answers.ts';
import { bindingIdentifiers } from './scope.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';

/**
 * Whether what a promise's `then` is handed for a fulfilment may be no function as the code runs,
 * which `then` passes the fulfilment through of (`promise-answers.ts`). What the code shows of a
 * value (`Shown`): a function — written there, the language's or the platform's, the module's own,
 * what `bind` makes, what a function answers each of whose bodies ends answering a function each
 * way through it, `return;` nowhere; none — what the code writes of none, `null`, `undefined`,
 * `void 0`, a literal, what is falsy of `&&`'s left, a name declared so, or given such a value, an
 * element a key the compile cannot read reads, which no type check holds there; or neither the
 * walk can tell, in doubt — what a call answers or a member holds of which it finds no function's
 * body, `options.transform` of `{ transform?: … }`, `cache(fn)`. Of a condition, either answer; of
 * `??` and `||`, what stands on their right; of what the code asserts, `held!`, `held as Fn`, what
 * the walk cannot tell is none. A name of a type that admits no none (`none-types.ts`) holds a
 * function but where the code shows none of a value it is given — or of no value at first, where
 * the type check does not hold it given one before it is read: in a function within the code that
 * declares it, or asserted given, `let held!: Fn`, `held!`. Of a parameter's object literal type that
 * requires the member, a name its pattern takes is one too; of another, or of none, a name holds
 * what each value it is given does, of no value at first none, and in doubt of a parameter of no
 * type. What may be no function, `then` passes the fulfilment through of: none, and in doubt.
 */

/** What the code shows of a value: a function, none, or neither, in doubt (see above). */
type Shown = 'doubt' | 'function' | 'none';

/** How many names in turn a value is followed through. */
const FOLLOWED = { names: 8 } as const;

/** The literals a callback may be written as that are no function. */
const LITERALS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.FalseKeyword,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TrueKeyword,
]);

/** The operators whose answer is what stands on their right where it is any: `??`, `||`, `,`, `=`. */
const RIGHT: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.BarBarToken,
  SyntaxKind.CommaToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** Whether `at` is no function as the code writes it: `null`, `undefined`, `void 0`, a literal. */
function isNone(at: Expression): boolean {
  return (
    LITERALS.has(at.kind) ||
    isVoidExpression(at) ||
    isObjectLiteralExpression(at) ||
    isArrayLiteralExpression(at) ||
    (isIdentifier(at) && at.text === 'undefined')
  );
}

/** What any of `shown` may be: none where any is, in doubt where any is, a function where all are. */
function either(shown: readonly Shown[]): Shown {
  if (shown.includes('none')) {
    return 'none';
  }
  return shown.includes('doubt') ? 'doubt' : 'function';
}

/**
 * Whether the code asserts `name` given where it reads it, `held!` — which the type check takes for
 * given there, whatever came before.
 */
function assertedAt(name: Identifier): boolean {
  for (
    let at: Node = name.parent;
    isParenthesizedExpression(at) ||
    isNonNullExpression(at) ||
    isAsExpression(at) ||
    isTypeAssertion(at) ||
    isSatisfiesExpression(at);
    at = at.parent
  ) {
    if (isNonNullExpression(at)) {
      return true;
    }
  }
  return false;
}

/**
 * What a member `at` reads holds: a function where the walk under way finds the bodies of what it
 * holds, in doubt where it finds none — nothing of it outside a walk.
 */
function memberShown(at: Expression): Shown {
  return calleeBodies(at)?.length === 0 ? 'doubt' : 'function';
}

/**
 * What an element read by a key holds: of a key written there as text, as a member read so does
 * (`memberShown`), the walk reading that member alone; of another — a number, a constant, any —
 * none: an element the code may have taken out since, `list.length = 0`, `list.shift()`, a place
 * past the end, a member of none the walk would not tell apart, which no type check holds there
 * (`noUncheckedIndexedAccess` aside).
 */
function elementShown(at: ElementAccessExpression): Shown {
  const key = unwrapped(at.argumentExpression);
  return isStringLiteral(key) || isNoSubstitutionTemplateLiteral(key) ? memberShown(at) : 'none';
}

/** The function, or the module, whose code `node` runs in: what the type check reads a flow of. */
function runsIn(node: Node): Node {
  let at = node.parent;
  while (
    !isSourceFile(at) &&
    !isArrowFunction(at) &&
    !isFunctionExpression(at) &&
    !isFunctionDeclaration(at) &&
    !isMethodDeclaration(at) &&
    !isConstructorDeclaration(at) &&
    !isGetAccessorDeclaration(at) &&
    !isSetAccessorDeclaration(at) &&
    !isClassStaticBlockDeclaration(at)
  ) {
    at = at.parent;
  }
  return at;
}

/**
 * What each value `declared` is given after it is declared — `name`'s — shows: none of one taken
 * off what it is given, `({ box: current } = state)`; what each other does.
 */
function givenShown(
  declared: ParameterDeclaration | VariableDeclaration,
  name: Identifier,
  depth: number,
): readonly Shown[] {
  return assignedTo(declared, name).map((each) =>
    each.keys.length > 0 ? 'none' : shownOf(each.value, depth),
  );
}

/**
 * What a parameter holds: none, of one optional, of the rest, or of a type that may admit none; of
 * a type that admits none not, a function but where its default or a value given it since shows
 * none; of none, what its default and those do — in doubt, of no default.
 */
function parameterShown(parameter: ParameterDeclaration, name: Identifier, depth: number): Shown {
  if (parameter.questionToken !== undefined || parameter.dotDotDotToken !== undefined) {
    return 'none';
  }
  const { initializer, type } = parameter;
  const values = [
    ...givenShown(parameter, name, depth),
    ...(initializer === undefined ? [] : [shownOf(initializer, depth)]),
  ];
  if (type !== undefined) {
    return admitsNone(type) || values.includes('none') ? 'none' : 'function';
  }
  return either(initializer === undefined ? ['doubt', ...values] : values);
}

/**
 * What a variable holds where `name` reads it: what each value it is given shows, its first among
 * them — of a type that admits none not, a function but where one shows none; of none at first,
 * none, but of such a type where the type check holds it given one before it is read: in the code
 * that declares it, unasserted (see above).
 */
function variableShown(declared: VariableDeclaration, name: Identifier, depth: number): Shown {
  const { initializer, type } = declared;
  const typed = type !== undefined && !admitsNone(type);
  const values = [
    ...givenShown(declared, name, depth),
    ...(initializer === undefined ? [] : [shownOf(initializer, depth)]),
  ];
  if (values.includes('none')) {
    return 'none';
  }
  if (initializer !== undefined) {
    return typed ? 'function' : either(values);
  }
  const unchecked =
    declared.exclamationToken !== undefined ||
    assertedAt(name) ||
    runsIn(name) !== runsIn(declared);
  return typed && !unchecked ? 'function' : 'none';
}

/**
 * Whether what `element`, of the pattern a parameter (`declared`) takes apart, takes is of an
 * object's literal type the parameter writes that requires it, of a function's type
 * (`memberAdmitsNone`) — a call's argument the type check holds to it; no other: a variable's, a
 * pattern within, a rest.
 */
function memberTyped(
  declared: ParameterDeclaration | VariableDeclaration,
  element: BindingElement,
): boolean {
  const { type } = declared;
  if (
    type === undefined ||
    !isParameterDeclaration(declared) ||
    !isTypeLiteralNode(type) ||
    element.parent !== declared.name ||
    element.dotDotDotToken !== undefined
  ) {
    return false;
  }
  const key = element.propertyName ?? element.name;
  return key !== undefined && isIdentifier(key) && !memberAdmitsNone(type.members, key.text);
}

/**
 * What a name a pattern takes (`name`, of `declared`) holds: of a member typed so (`memberTyped`), a
 * function but where a value given it since shows none; of another, what those show, and what its
 * default does — of no default, in doubt: what it takes may be missing.
 */
function takenShown(
  declared: ParameterDeclaration | VariableDeclaration,
  name: Identifier,
  depth: number,
): Shown {
  const bound = bindingIdentifiers(declared.name).find((each) => each.text === name.text);
  const element = bound?.parent;
  if (element === undefined || !isBindingElement(element)) {
    return 'doubt';
  }
  const given = givenShown(declared, name, depth);
  if (memberTyped(declared, element)) {
    return given.includes('none') ? 'none' : 'function';
  }
  const taken = element.initializer === undefined ? 'doubt' : shownOf(element.initializer, depth);
  return either([taken, ...given]);
}

/**
 * What `name` holds (see above): of the module's own function or class, a function; of an import,
 * as a member of it does; of a parameter, a variable or a name a pattern takes, as each does; of a
 * loop's, a `catch`'s, a global's, in doubt.
 */
function namedShown(name: Identifier, depth: number): Shown {
  const declaring = declaringOf(name);
  if (declaring?.own !== undefined) {
    return 'function';
  }
  const declared = declaring?.variable;
  if (declared === undefined) {
    return declaring?.imported === undefined ? 'doubt' : memberShown(name);
  }
  if (!isIdentifier(declared.name)) {
    return takenShown(declared, name, depth);
  }
  return isParameterDeclaration(declared)
    ? parameterShown(declared, name, depth)
    : variableShown(declared, name, depth);
}

/**
 * How `statement` ends, each way through it: answering — a `return`, a `throw`, a block whose last
 * statement does, an `if` both of whose branches do (a function); answering nothing, where it falls
 * through its end, of no `else`, or of another statement last (none); in doubt, of a `switch`, a
 * `try`, a loop, a label.
 */
function endShown(statement: Statement): Shown {
  let at: Statement | undefined = statement;
  while (at !== undefined && isBlock(at)) {
    at = at.statements.at(-1);
  }
  if (at === undefined) {
    return 'none';
  }
  if (isIfStatement(at)) {
    return at.elseStatement === undefined
      ? 'none'
      : either([endShown(at.thenStatement), endShown(at.elseStatement)]);
  }
  if (isReturnStatement(at) || isThrowStatement(at)) {
    return 'function';
  }
  return at.kind === SyntaxKind.ExpressionStatement || at.kind === SyntaxKind.VariableStatement
    ? 'none'
    : 'doubt';
}

/**
 * What `body`, a function a call may run, answers: of `async` or a generator, a promise or an
 * iterator, none; of a `return;` of its own, none; what each `return` of its own answers, and how
 * its code ends (`endShown`).
 */
function answeredShown(body: Node, depth: number): Shown {
  if (
    !isArrowFunction(body) &&
    !isFunctionExpression(body) &&
    !isFunctionDeclaration(body) &&
    !isMethodDeclaration(body)
  ) {
    return 'doubt';
  }
  const async = body.modifiers?.some((each) => each.kind === SyntaxKind.AsyncKeyword) === true;
  const code = body.body;
  if (code === undefined) {
    return 'doubt';
  }
  if (async || body.asteriskToken !== undefined || returnsNothing(body)) {
    return 'none';
  }
  const ending = isBlock(code) ? endShown(code) : 'function';
  return either([ending, ...returnsOf(body).map((answer) => shownOf(answer, depth))]);
}

/**
 * What `call` answers: a function of `bind`; what each body the walk finds a call of it may run
 * answers (`answeredShown`), `cloner()` of `() => (row) => …` — in doubt of none it finds, and a
 * function outside a walk.
 */
function calledShown(call: CallExpression, depth: number): Shown {
  const callee = unwrapped(call.expression);
  if (isPropertyAccessExpression(callee) && callee.name.text === 'bind') {
    return 'function';
  }
  const bodies = calleeBodies(callee);
  if (bodies === undefined) {
    return 'function';
  }
  return bodies.length === 0 ? 'doubt' : either(bodies.map((body) => answeredShown(body, depth)));
}

/** What a binary operator answers: of `??`, `||`, `,` and `=`, what its right does; none of another. */
function operatedShown(at: BinaryExpression, depth: number): Shown {
  return RIGHT.has(at.operatorToken.kind) ? shownOf(at.right, depth) : 'none';
}

/**
 * What `value` shows, past `FOLLOWED.names` names in doubt (see above): of what the code asserts,
 * `held!`, `held as Fn`, `<Fn>held`, none where it is in doubt; of what it awaits, none or in doubt;
 * of parentheses and of `satisfies`, what they hold.
 */
function shownOf(written: Expression, depth: number): Shown {
  let value = written;
  while (isParenthesizedExpression(value) || isSatisfiesExpression(value)) {
    value = value.expression;
  }
  if (isAwaitExpression(value)) {
    // What a promise settles with, which no type check of the promise holds: none where what it
    // awaits shows none, in doubt else — the left of `??`, a member, may be a promise of none.
    return shownOf(value.expression, depth) === 'none' ? 'none' : 'doubt';
  }
  if (isNonNullExpression(value) || isAsExpression(value) || isTypeAssertion(value)) {
    const shown = shownOf(value.expression, depth);
    return shown === 'doubt' ? 'none' : shown;
  }
  if (isConditionalExpression(value)) {
    return either([shownOf(value.whenTrue, depth), shownOf(value.whenFalse, depth)]);
  }
  if (isBinaryExpression(value)) {
    return operatedShown(value, depth);
  }
  return shownAt(value, depth);
}

/** What `at`, a value no wrapper holds, shows (see above). */
function shownAt(at: Expression, depth: number): Shown {
  if (isNone(at)) {
    return 'none';
  }
  if (isArrowFunction(at) || isFunctionExpression(at) || isClassExpression(at)) {
    return 'function';
  }
  if (globalPathOf(at) !== undefined) {
    return 'function';
  }
  if (isIdentifier(at)) {
    return depth <= 0 ? 'doubt' : namedShown(at, depth - 1);
  }
  if (isCallExpression(at)) {
    return depth <= 0 ? 'doubt' : calledShown(at, depth - 1);
  }
  if (isElementAccessExpression(at)) {
    return elementShown(at);
  }
  return isPropertyAccessExpression(at) ? memberShown(at) : 'doubt';
}

/** Whether `given`, handed where a function is called back, may be none as the code runs (see above). */
export function mayBeUncallable(given: Expression): boolean {
  return shownOf(given, FOLLOWED.names) !== 'function';
}
