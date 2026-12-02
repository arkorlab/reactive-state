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
  isFunctionDeclaration,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  isYieldExpression,
  type NewExpression,
  type Node,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { ownsThis } from './class-member-entries.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import {
  framedQuietData,
  framedQuietInputs,
  framedQuietPrimitive,
} from './framed-native-evaluation.ts';
import { metadataArguments } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import {
  basesOf,
  type Constructible,
  constructorOf,
  type ConstructorLike,
  type InstanceField,
  instanceFields,
  isConstructible,
  superCalls,
} from './instance-fields.ts';
import { answersOf } from './kept-code.ts';
import {
  constructionInputs,
  constructorDefaultOrigins,
  type ConstructorInputs,
  writtenInputs,
} from './write-constructor-inputs.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';
import { type Callees, type Invocation, invocationsOf } from './write-handed-formals.ts';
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

/** The same source function can return a fresh shell whose members still carry an input. */
const FRESH_RECURSION = {
  shallow: new WeakMap<Node, boolean>(),
  deep: new WeakMap<Node, boolean>(),
};
const NO_NATIVE: ReadonlySet<string> = new Set();

/** Sources read together, in the receiver and parameter scope of a field's initializer if any. */
interface ScopedSources {
  readonly owner: Node | undefined;
  readonly sources: readonly Source[];
}

/** Active and complete answers of one read mode in a proof. */
interface AnswerReads {
  readonly active: Set<Node>;
  readonly complete: Map<Node, Reached>;
}

/** Each proof reuses complete answers while keeping whole and member reads independent. */
interface Proof {
  readonly callees: Callees;
  readonly shallow: AnswerReads;
  readonly deep: AnswerReads;
  recursiveFallbacks: number;
}

/** Each answer keeps its own pending field origins and visits each construction once. */
interface Trace {
  readonly proof: Proof;
  readonly answer: Node | undefined;
  readonly instances: Map<Constructible, ConstructedInstance | null>;
  readonly defaultReads: Map<Expression, DefaultRead>;
  readonly possibleDefaults: Set<Expression>;
  readonly pending: ScopedSources[];
}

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
  const proof: Proof = {
    callees,
    shallow: { active: new Set(), complete: new Map() },
    deep: { active: new Set(), complete: new Map() },
    recursiveFallbacks: 0,
  };
  return traced([{ node: root, deep }], undefined, proof) !== 'none';
}

/** What the values `start` and their constructed fields reach in one answer's scope. */
function traced(start: readonly Source[], answer: Node | undefined, proof: Proof): Reached {
  const trace: Trace = {
    proof,
    answer,
    instances: new Map(),
    defaultReads: new Map(),
    possibleDefaults: new Set(),
    pending: [{ owner: undefined, sources: start }],
  };
  let reached: Reached = 'none';
  for (let each = trace.pending.pop(); each !== undefined; each = trace.pending.pop()) {
    const result = tracedValues(each, trace);
    if (result === 'formal') return result;
    if (result === 'own') reached = result;
  }
  return reached;
}

/** Read each scoped source once in each mode. */
function tracedValues({ owner, sources }: ScopedSources, trace: Trace): Reached {
  let reached: Reached = 'none';
  const shallow = new Set<Node>();
  const deep = new Set<Node>();
  const pending = [...sources];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = unwrapped(each.node);
    const seen = each.deep ? deep : shallow;
    if (seen.has(at)) continue;
    seen.add(at);
    const step = stepOf(at, each.deep, owner, trace);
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

/** What `at`, a value a function answers or what a constructed field holds, is or holds next. */
function stepOf(at: Expression, deep: boolean, field: Node | undefined, trace: Trace): Step {
  if (isIdentifier(at)) return namedStep(at, deep, field, trace);
  if (at.kind === SyntaxKind.ThisKeyword || at.kind === SyntaxKind.SuperKeyword)
    return scopedStep(thisOwner(at), field, trace.answer);
  if (isPropertyAccessExpression(at) || isElementAccessExpression(at))
    return onTo([{ node: at.expression, deep: true }]);
  if (isCallExpression(at) || isNewExpression(at)) return callStep(at, deep, trace);
  return composedStep(at, deep, trace);
}

/** A constructor's own inputs are already followed at `new`; an answer's are followed at its call. */
function scopedStep(
  owner: Node | undefined,
  field: Node | undefined,
  answer: Node | undefined,
): Step {
  if (owner === undefined) return FORMAL;
  if (owner === field) return NONE;
  return owner === answer ? OWN : FORMAL;
}

/** What `at`, a condition, an operation, an `await`, a `yield` or another expression, is or holds next. */
function composedStep(at: Expression, deep: boolean, trace: Trace): Step {
  if (isConditionalExpression(at))
    return onTo([
      { node: at.whenTrue, deep },
      { node: at.whenFalse, deep },
    ]);
  if (isBinaryExpression(at)) return onTo(operandSources(at, deep));
  if (isAwaitExpression(at)) return onTo([{ node: at.expression, deep }]);
  // What a generator is sent is what code that runs it hands it.
  if (isYieldExpression(at)) return FORMAL;
  return deep ? heldStep(at, trace) : NONE;
}

/** The function whose `this` `at` reads: the one around it, but an arrow, or a class. */
function thisOwner(at: Node): Node | undefined {
  for (let each = at.parent; !isSourceFile(each); each = each.parent)
    if (ownsThis(each)) return each;
  return undefined;
}

/** What a name is or holds next: a formal's, `arguments`', or the values a variable may hold. */
function namedStep(at: Identifier, deep: boolean, field: Node | undefined, trace: Trace): Step {
  const declaration = frameDeclarationOf(at);
  // `arguments` holds what a call hands the function.
  if (declaration === undefined) return at.text === 'arguments' ? FORMAL : NONE;
  if (isParameterDeclaration(declaration)) {
    if (declaration.parent !== field) return scopedStep(declaration.parent, field, trace.answer);
    readParameterDefaults(declaration, at, trace);
    const sources = assignedTo(declaration, at).map(({ value }) => elementSource(value));
    return withMemberSources(at, deep, sources);
  }
  return isVariableDeclaration(declaration) ? variableStep(declaration, at, deep) : NONE;
}

interface DefaultRead {
  readonly owner: Node;
  readonly values: Set<Expression>;
}

/** Follow a constructor default only if it can run and a retained field reads its parameter. */
function readParameterDefaults(
  parameter: ParameterDeclaration,
  at: Identifier,
  trace: Trace,
): void {
  for (const { initializer, value } of constructorDefaultOrigins(parameter, at.text)) {
    const read = trace.defaultReads.get(initializer) ?? {
      owner: parameter.parent,
      values: new Set<Expression>(),
    };
    if (read.values.has(value)) continue;
    read.values.add(value);
    trace.defaultReads.set(initializer, read);
    if (trace.possibleDefaults.has(initializer)) queueDefaults([value], read.owner, trace);
  }
}

function queueDefaults(values: Iterable<Expression>, owner: Node, trace: Trace): void {
  trace.pending.push({ owner, sources: [...values].map((value) => elementSource(value)) });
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
  return withMemberSources(at, deep, sources);
}

/** A deep read may reach any member, including one written through a descendant path. */
function withMemberSources(at: Identifier, deep: boolean, sources: Source[]): Step {
  if (deep) {
    for (const given of membersGiven(at)) sources.push({ node: given.value, deep: true });
  }
  return onTo(sources);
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
 * construction makes can hold what it is handed or what its source code installs in fields.
 * A constructor's answer can replace the new instance. A module's namespace holds none.
 */
function callStep(call: CallExpression | NewExpression, deep: boolean, trace: Trace): Step {
  if (call.expression.kind === SyntaxKind.ImportKeyword) return NONE;
  const { callees } = trace.proof;
  const path = callees.nativePathOf(call.expression);
  if (path !== undefined) return nativeHands(call, path, deep) ? onTo(handedSources(call)) : NONE;
  const construction = deep && isNewExpression(call) ? invocationsOf(call, callees)[0] : undefined;
  if (construction !== undefined) addConstructedFields(call, construction, trace);
  const handed = onTo(handedSources(call, construction));
  const { functions, unread } = construction?.resolved ?? callees.functionsOf(call.expression, []);
  if (unread && construction === undefined) return handed;
  let hands = construction !== undefined;
  for (const fn of functions) {
    const self = fn === trace.answer && isCallExpression(call) && callsSelf(call, fn);
    const reached = answered(fn, deep, trace, self);
    if (reached === 'formal') return FORMAL;
    hands ||= reached === 'own';
  }
  return hands ? handed : NONE;
}

/** A `super` site supplies its written arguments within the derived constructor's scope. */
function superInputs(site: CallExpression, ctor: ConstructorLike, trace: Trace): ConstructorInputs {
  const inputs = writtenInputs(site);
  trace.pending.push({
    owner: ctor,
    sources: site.arguments.map((argument) => elementSource(argument)),
  });
  return inputs;
}

/** Possible defaults are matched with the field reads, regardless of the order each is found. */
function noteConstructorDefaults(
  ctor: ConstructorLike,
  inputs: ConstructorInputs,
  trace: Trace,
): void {
  if (
    !ctor.parameters.some(
      (parameter) => parameter.initializer !== undefined || !isIdentifier(parameter.name),
    )
  )
    return;
  const bindings = metadataArguments(ctor, inputs.given, new Map());
  const defaults = metadataDefaults(ctor, bindings, {
    unknownFrom: inputs.unknownFrom,
    provesMembers: accessorLiteralArgument,
  });
  for (const value of defaults) {
    if (trace.possibleDefaults.has(value)) continue;
    trace.possibleDefaults.add(value);
    const read = trace.defaultReads.get(value);
    if (read !== undefined) queueDefaults(read.values, read.owner, trace);
  }
}

interface Construction {
  readonly made: Constructible;
  readonly inputs: ConstructorInputs;
}

/** The source-known fields of an instance and its bases, unless replaced with fresh data. */
function addConstructedFields(
  site: CallExpression | NewExpression,
  invocation: Invocation,
  trace: Trace,
): void {
  if (invocation.callee === undefined) return;
  const inputs = constructionInputs(site, invocation);
  const roots: Constructible[] = [
    ...trace.proof.callees.classesOf(invocation.callee),
    ...invocation.resolved.functions.filter((fn) => isConstructible(fn)),
  ];
  const pending: Construction[] = roots.map((made) => ({ made, inputs }));
  const scopes = new Map<Node, Source[]>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    pending.push(...visitConstruction(next, scopes, trace));
  }
  for (const [owner, sources] of scopes) trace.pending.push({ owner, sources });
}

interface ConstructedInstance {
  readonly ctor: ConstructorLike | undefined;
  readonly bases: readonly Constructible[];
  readonly supplied: readonly ConstructorInputs[];
  readonly sites: Set<Node>;
}

/** A declaration's fields are read once, with new argument sites adding possible defaults. */
function visitConstruction(
  { made, inputs }: Construction,
  scopes: Map<Node, Source[]>,
  trace: Trace,
): readonly Construction[] {
  const instance = readInstance(made, scopes, trace);
  if (instance === null || instance.sites.has(inputs.site)) return [];
  instance.sites.add(inputs.site);
  const { ctor, bases, supplied } = instance;
  if (ctor !== undefined) noteConstructorDefaults(ctor, inputs, trace);
  if (supplied.length > 0 && instance.sites.size > 1) return [];
  const forwarded = supplied.length > 0 ? supplied : [inputs];
  return bases.flatMap((base) => forwarded.map((given) => ({ made: base, inputs: given })));
}

/** Capture a declaration's lexical field and `super` sources only once per answer. */
function readInstance(
  made: Constructible,
  scopes: Map<Node, Source[]>,
  trace: Trace,
): ConstructedInstance | null {
  const known = trace.instances.get(made);
  if (known !== undefined) return known;
  const fields = instanceFields(made);
  if (fields === undefined) {
    trace.instances.set(made, null);
    return null;
  }
  addFieldSources(made, fields, scopes);
  const ctor = constructorOf(made);
  const bases = basesOf(made);
  const supplied =
    bases === undefined || ctor === undefined
      ? []
      : superCalls(ctor).map((call) => superInputs(call, ctor, trace));
  const instance = { ctor, bases: bases?.constructibles ?? [], supplied, sites: new Set<Node>() };
  trace.instances.set(made, instance);
  return instance;
}

/** Fields of the same initializer or constructor share one scan of their source values. */
function addFieldSources(
  made: Constructible,
  fields: readonly InstanceField[],
  scopes: Map<Node, Source[]>,
): void {
  for (const { owner = made, value } of fields) {
    const sources = scopes.get(owner) ?? [];
    sources.push(elementSource(value));
    scopes.set(owner, sources);
  }
}

/** What a call hands what it runs: the callee's receiver and its arguments, each with what it holds. */
function handedSources(
  call: CallExpression | NewExpression,
  construction?: Invocation,
): readonly Source[] {
  const callee = unwrapped(call.expression);
  const member = isPropertyAccessExpression(callee) || isElementAccessExpression(callee);
  const receiver = member ? [callee.expression] : [];
  const given = construction?.actuals.map(({ value }) => value) ?? call.arguments ?? [];
  return [...receiver, ...given].map((each) => elementSource(each));
}

/**
 * Whether what `call`, of the language's `path`, answers may be what it is handed, or hold it: a
 * call's, but a new answer's (`freshNative`); a construction's at a member, or a `Proxy`'s.
 */
function nativeHands(call: CallExpression | NewExpression, path: string, deep: boolean): boolean {
  return isNewExpression(call) ? deep || path === 'Proxy' : !freshNative(path);
}

/** A direct lexical call of the same function, with no receiver or optional access. */
function callsSelf(call: CallExpression, fn: Node): boolean {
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
function freshRecursiveAnswers(fn: Node, deep: boolean): boolean {
  const cache = deep ? FRESH_RECURSION.deep : FRESH_RECURSION.shallow;
  const cached = cache.get(fn);
  if (cached !== undefined) return cached;
  const answer = fixedRecursiveAnswer(fn);
  const fresh = answer !== undefined && freshAnswerArms(fn, answer, deep);
  cache.set(fn, fresh);
  return fresh;
}

/** What `fn`'s answers — `deep`, what they hold — reach. */
function answered(fn: Node, deep: boolean, trace: Trace, self = false): Reached {
  const { proof } = trace;
  const { active, complete } = deep ? proof.deep : proof.shallow;
  if (active.has(fn)) {
    if (self && freshRecursiveAnswers(fn, deep)) return 'none';
    // Keep possible forwarding without another frame, but don't record it as a complete proof.
    proof.recursiveFallbacks += 1;
    return 'own';
  }
  const cached = complete.get(fn);
  if (cached !== undefined) return cached;
  const { recursiveFallbacks } = proof;
  active.add(fn);
  try {
    const answers = answersOf(fn).map((node) => ({ node, deep }));
    const result = traced(answers, fn, proof);
    // A fallback anywhere below this answer may make its result depend on the active callers.
    if (recursiveFallbacks === proof.recursiveFallbacks) complete.set(fn, result);
    return result;
  } finally {
    active.delete(fn);
  }
}

/** What an object or an array the code makes holds: its members' and its elements' values, and what its getters answer. */
function heldStep(at: Expression, trace: Trace): Step {
  if (isArrayLiteralExpression(at)) return onTo(at.elements.map((each) => elementSource(each)));
  return isObjectLiteralExpression(at) ? memberStep(at, trace) : NONE;
}

/** The values an object the code makes holds at its members, and what its getters answer. */
function memberStep(object: ObjectLiteralExpression, trace: Trace): Step {
  const sources: Source[] = [];
  for (const member of object.properties) {
    if (isPropertyAssignment(member)) sources.push({ node: member.initializer, deep: true });
    else if (isShorthandPropertyAssignment(member) && isIdentifier(member.name))
      sources.push({ node: member.name, deep: true });
    else if (isSpreadAssignment(member)) sources.push({ node: member.expression, deep: true });
    else if (isGetAccessorDeclaration(member) && answered(member, true, trace) === 'formal')
      return FORMAL;
  }
  return onTo(sources);
}
