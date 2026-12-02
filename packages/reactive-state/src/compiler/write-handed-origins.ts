import {
  type BinaryExpression,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isCatchClause,
  isConditionalExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  isYieldExpression,
  type NewExpression,
  type Node,
  type ObjectLiteralExpression,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { ownsThis } from './class-member-entries.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { answersOf } from './kept-code.ts';
import { assignedTo } from './write-declarations.ts';
import { type Callees, invocationsOf } from './write-handed-formals.ts';
import { freshNative } from './write-handed-natives.ts';
import { loopAssigned } from './write-handed-patterns.ts';
import { membersGiven } from './write-members.ts';

/**
 * Whether what a write through a name lands in may be what a formal holds (`write-handed-climb.ts`),
 * read back through every value the name may take: its initializer, what code assigns it, what a
 * pattern or a loop takes it from, a branch of a condition, what a call answers.
 */

/** A value what is written may be — or, `deep`, may hold at a member. */
interface Source {
  readonly node: Expression;
  readonly deep: boolean;
}

/**
 * What the values a trace reads reach: a formal, `this` or what code the trace does not read hands
 * (`formal`); a formal or the `this` of the function whose answers it reads, which a call of it
 * hands it (`own`); neither.
 */
type Reached = 'formal' | 'own' | 'none';

/** What a value is or holds next: the values it may be, and what it reaches itself. */
interface Step {
  readonly sources: readonly Source[];
  readonly reached: Reached;
}

/** A value that may be a formal, `this`, or what code the trace does not read hands. */
const FORMAL: Step = { sources: [], reached: 'formal' };

/** A value that may be a formal or the `this` of the function whose answers the trace reads. */
const OWN: Step = { sources: [], reached: 'own' };

/** A value that holds nothing the trace reads: new where it is made, text, a number. */
const NONE: Step = { sources: [], reached: 'none' };

/** The operators whose expression may be either operand. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** Active answer searches keep whole values and member values independent. */
const ANSWERING = { shallow: new Set<Node>(), deep: new Set<Node>() };

/**
 * Whether what a write through `root` lands in — `root`'s value, or with `deep` what it holds at a
 * member — may be what a formal holds or a part of it, or `this`: through a name, every value it
 * may take in turn — its initializer, what code assigns it, what a pattern takes apart, what a
 * `for … of` iterates, with `deep` what code assigns its members — either branch of a condition,
 * what a member is read off, and what a call answers: what the functions it runs answer — of what
 * the call hands them too where they answer a formal of their own — or, where it may run code the
 * compile does not read or the language's whose answer is not new, anything it is handed. With
 * `deep`, what an object or an array the code makes holds too.
 */
export function formalBehind(root: Expression, deep: boolean, callees: Callees): boolean {
  return traced([{ node: root, deep }], undefined, callees) !== 'none';
}

/** What the values `start` may be reach, those `own` answers where it is a function's. */
function traced(start: readonly Source[], own: Node | undefined, callees: Callees): Reached {
  let reached: Reached = 'none';
  const shallow = new Set<Node>();
  const deep = new Set<Node>();
  const pending = [...start];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = unwrapped(each.node);
    const seen = each.deep ? deep : shallow;
    if (seen.has(at)) continue;
    seen.add(at);
    const step = stepOf(at, each.deep, own, callees);
    if (step.reached === 'formal') return step.reached;
    if (step.reached === 'own') reached = step.reached;
    pending.push(...step.sources);
  }
  return reached;
}

/** The step on to `sources`. */
function onTo(sources: readonly Source[]): Step {
  return { sources, reached: 'none' };
}

/** What `each`, a value a call is handed or an array holds, holds: what it spreads, of a spread. */
function elementSource(each: Expression): Source {
  return { node: isSpreadElement(each) ? each.expression : each, deep: true };
}

/** What `at`, a value of a function `own` answers or of none, is or holds next. */
function stepOf(at: Expression, deep: boolean, own: Node | undefined, callees: Callees): Step {
  if (isIdentifier(at)) return namedStep(at, deep, own);
  if (at.kind === SyntaxKind.ThisKeyword || at.kind === SyntaxKind.SuperKeyword)
    return own !== undefined && thisOwner(at) === own ? OWN : FORMAL;
  if (isPropertyAccessExpression(at) || isElementAccessExpression(at))
    return onTo([{ node: at.expression, deep: true }]);
  if (isCallExpression(at) || isNewExpression(at)) return callStep(at, deep, callees);
  return composedStep(at, deep, callees);
}

/** What `at`, a condition, an operation, an `await`, a `yield` or another expression, is or holds next. */
function composedStep(at: Expression, deep: boolean, callees: Callees): Step {
  if (isConditionalExpression(at))
    return onTo([
      { node: at.whenTrue, deep },
      { node: at.whenFalse, deep },
    ]);
  if (isBinaryExpression(at)) return onTo(operandSources(at, deep));
  if (isAwaitExpression(at)) return onTo([{ node: at.expression, deep }]);
  // What a generator is sent is what code that runs it hands it.
  if (isYieldExpression(at)) return FORMAL;
  return deep ? heldStep(at, callees) : NONE;
}

/** The function whose `this` `at` reads: the one around it, but an arrow, or a class. */
function thisOwner(at: Node): Node | undefined {
  for (let each = at.parent; !isSourceFile(each); each = each.parent)
    if (ownsThis(each)) return each;
  return undefined;
}

/** What a name is or holds next: a formal's, `arguments`', or the values a variable may hold. */
function namedStep(at: Identifier, deep: boolean, own: Node | undefined): Step {
  const declaration = frameDeclarationOf(at);
  // `arguments` holds what a call hands the function.
  if (declaration === undefined) return at.text === 'arguments' ? FORMAL : NONE;
  if (isParameterDeclaration(declaration)) return declaration.parent === own ? OWN : FORMAL;
  return isVariableDeclaration(declaration) ? variableStep(declaration, at, deep) : NONE;
}

/**
 * The values a variable may hold: what its loop iterates; its initializer and what code assigns
 * it, of which a pattern's name holds a part; with `deep`, what code assigns its members. What a
 * `catch` catches, or a loop's head assigns, may be anything.
 */
function variableStep(declaration: VariableDeclaration, at: Identifier, deep: boolean): Step {
  const { parent } = declaration;
  if (isCatchClause(parent) || loopAssigned(declaration)) return FORMAL;
  const loop = parent.parent;
  if (isForOfStatement(loop) && loop.initializer === parent)
    return onTo([{ node: loop.expression, deep: true }]);
  if (isForInStatement(loop) && loop.initializer === parent) return NONE;
  const part = deep || !isIdentifier(declaration.name);
  const { initializer } = declaration;
  const sources: Source[] = initializer === undefined ? [] : [{ node: initializer, deep: part }];
  for (const given of assignedTo(declaration, at))
    sources.push({ node: given.value, deep: part || given.keys.length > 0 });
  if (!deep) return onTo(sources);
  // What a member code gives it holds is what it holds.
  const members = membersGiven(at).filter((given) => given.path.length === 1);
  return onTo([...sources, ...members.map((given) => ({ node: given.value, deep: true }))]);
}

/** The operands an expression of `at`'s operator may be: either of `||`, `&&`, `??`; the right of `=` and `,`. */
function operandSources(at: BinaryExpression, deep: boolean): readonly Source[] {
  const operator = at.operatorToken.kind;
  const right = { node: at.right, deep };
  if (operator === SyntaxKind.EqualsToken || operator === SyntaxKind.CommaToken) return [right];
  return EITHER.has(operator) ? [{ node: at.left, deep }, right] : [];
}

/**
 * What a call answers may be: what the functions it runs answer, and what it hands them — the
 * callee's receiver and its arguments — where they answer a formal or `this` of their own, or may
 * be code the compile does not read, or one of the language's whose answer is not new. What a
 * construction makes can hold what it is handed. A constructor's answer can replace the new
 * instance and supply a member of its own. A module's namespace holds none.
 */
function callStep(call: CallExpression | NewExpression, deep: boolean, callees: Callees): Step {
  if (call.expression.kind === SyntaxKind.ImportKeyword) return NONE;
  const handed = onTo(handedSources(call));
  const path = callees.nativePathOf(call.expression);
  if (path !== undefined) return nativeHands(call, path, deep) ? handed : NONE;
  const construction = deep && isNewExpression(call);
  const made = construction ? invocationsOf(call, callees)[0]?.resolved : undefined;
  const { functions, unread } = made ?? callees.functionsOf(call.expression, []);
  if (unread && !construction) return handed;
  let hands = construction;
  for (const fn of functions) {
    const reached = answered(fn, deep, callees);
    if (reached === 'formal') return FORMAL;
    hands ||= reached === 'own';
  }
  return hands ? handed : NONE;
}

/** What a call hands what it runs: the callee's receiver and its arguments, each with what it holds. */
function handedSources(call: CallExpression | NewExpression): readonly Source[] {
  const callee = unwrapped(call.expression);
  const member = isPropertyAccessExpression(callee) || isElementAccessExpression(callee);
  const receiver = member ? [callee.expression] : [];
  return [...receiver, ...(call.arguments ?? [])].map((each) => elementSource(each));
}

/**
 * Whether what `call`, of the language's `path`, answers may be what it is handed, or hold it: a
 * call's, but a new answer's (`freshNative`); a construction's at a member, or a `Proxy`'s.
 */
function nativeHands(call: CallExpression | NewExpression, path: string, deep: boolean): boolean {
  return isNewExpression(call) ? deep || path === 'Proxy' : !freshNative(path);
}

/** What `fn`'s answers — `deep`, what they hold — reach. */
function answered(fn: Node, deep: boolean, callees: Callees): Reached {
  const active = deep ? ANSWERING.deep : ANSWERING.shallow;
  // A recursive answer may forward its receiver or arguments without another frame.
  if (active.has(fn)) return 'own';
  active.add(fn);
  try {
    const answers = answersOf(fn).map((node) => ({ node, deep }));
    return traced(answers, fn, callees);
  } finally {
    active.delete(fn);
  }
}

/** What an object or an array the code makes holds: its members' and its elements' values, and what its getters answer. */
function heldStep(at: Expression, callees: Callees): Step {
  if (isArrayLiteralExpression(at)) return onTo(at.elements.map((each) => elementSource(each)));
  return isObjectLiteralExpression(at) ? memberStep(at, callees) : NONE;
}

/** The values an object the code makes holds at its members, and what its getters answer. */
function memberStep(object: ObjectLiteralExpression, callees: Callees): Step {
  const sources: Source[] = [];
  for (const member of object.properties) {
    if (isPropertyAssignment(member)) sources.push({ node: member.initializer, deep: true });
    else if (isShorthandPropertyAssignment(member) && isIdentifier(member.name))
      sources.push({ node: member.name, deep: true });
    else if (isSpreadAssignment(member)) sources.push({ node: member.expression, deep: true });
    else if (isGetAccessorDeclaration(member) && answered(member, true, callees) === 'formal')
      return FORMAL;
  }
  return onTo(sources);
}
