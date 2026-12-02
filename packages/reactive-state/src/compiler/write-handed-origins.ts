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
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  isYieldExpression,
  type NewExpression,
  type Node,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  SyntaxKind,
  type TaggedTemplateExpression,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { ownsThis } from './class-member-entries.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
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
  applicableParameterDefaults,
  bindingDefaultOrigins,
  callParameterDefaults,
  constructionInputs,
  type ConstructorInputs,
  writtenInputs,
} from './write-constructor-inputs.ts';
import {
  type Callees,
  type Invocation,
  invocationsOf,
  type Resolved,
  taggedInvocation,
} from './write-handed-formals.ts';
import { freshNative } from './write-handed-natives.ts';
import { loopAssigned } from './write-handed-patterns.ts';
import { membersGiven } from './write-members.ts';
import {
  assignedOrigins,
  elementSource,
  handedSources,
  type Source,
} from './write-origin-values.ts';
import { callsSelf, freshRecursiveAnswers } from './write-recursive-answers.ts';

/**
 * Whether what a write through a name lands in may be what a formal holds (`write-handed-climb.ts`),
 * read back through every value the name may take: its initializer, what code assigns it, what a
 * pattern or a loop takes it from, a branch of a condition, what a call answers.
 */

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

/** Sources read together, in the receiver and parameter scope of a field's initializer if any. */
interface ScopedSources {
  readonly owner: Node | undefined;
  readonly sources: readonly Source[];
}

/** Active and complete answers of one read mode in a proof. */
interface AnswerReads {
  readonly active: Set<Node>;
  readonly complete: Map<Node, Map<string, Reached>>;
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
  readonly answerDefaults: ReadonlySet<Expression>;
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
function traced(
  start: readonly Source[],
  answer: Node | undefined,
  proof: Proof,
  defaults: readonly Expression[] = [],
): Reached {
  const trace: Trace = {
    proof,
    answer,
    answerDefaults: new Set(defaults),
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

/** What `at`, a value a function answers or what a constructed field holds, is or holds next. */
function stepOf(at: Expression, deep: boolean, field: Node | undefined, trace: Trace): Step {
  if (isIdentifier(at)) return namedStep(at, deep, field, trace);
  if (at.kind === SyntaxKind.ThisKeyword || at.kind === SyntaxKind.SuperKeyword)
    return scopedStep(thisOwner(at), field, trace.answer);
  if (isPropertyAccessExpression(at) || isElementAccessExpression(at))
    return onTo([{ node: at.expression, deep: true }]);
  if (isCallExpression(at) || isNewExpression(at)) return callStep(at, deep, trace);
  if (isTaggedTemplateExpression(at)) return tagStep(at, deep, trace);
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

/** What a name may be or hold, including the members assigned on a declared function. */
function namedStep(at: Identifier, deep: boolean, field: Node | undefined, trace: Trace): Step {
  const binding = frameDeclarationOf(at);
  // `arguments` holds what a call hands the function.
  if (binding === undefined) return at.text === 'arguments' ? FORMAL : NONE;
  if (isParameterDeclaration(binding)) return parameterStep(binding, at, { deep, field }, trace);
  if (isVariableDeclaration(binding)) return variableStep(binding, at, deep);
  return deep && isFunctionDeclaration(binding) ? withMemberSources(at, deep, []) : NONE;
}

function parameterStep(
  parameter: ParameterDeclaration,
  at: Identifier,
  { deep, field }: { readonly deep: boolean; readonly field: Node | undefined },
  trace: Trace,
): Step {
  const reached = scopedStep(parameter.parent, field, trace.answer).reached;
  if (reached === 'formal') return FORMAL;
  const constructorField = parameter.parent === field;
  const part = deep || constructorField || !isIdentifier(parameter.name);
  const sources = assignedOrigins(parameter, at, deep).map(({ value, keys }) =>
    elementSource(value, part || keys.length > 0),
  );
  const defaults =
    constructorField || trace.answerDefaults.size > 0
      ? bindingDefaultOrigins(parameter, at.text)
      : [];
  for (const origin of defaults) {
    if (constructorField)
      registerDefaultRead(origin.initializer, origin.value, parameter.parent, trace);
    else if ((deep || !origin.rest) && trace.answerDefaults.has(origin.initializer))
      sources.push(elementSource(origin.value, deep || origin.deep));
  }
  return withMemberSources(at, deep, sources, reached);
}

interface DefaultRead {
  readonly owner: Node;
  readonly values: Set<Expression>;
}

/** A conditional field value may be discovered before or after its default is selected. */
function registerDefaultRead(
  initializer: Expression,
  value: Expression,
  owner: Node,
  trace: Trace,
): void {
  const read = trace.defaultReads.get(initializer) ?? { owner, values: new Set<Expression>() };
  if (read.values.has(value)) return;
  read.values.add(value);
  trace.defaultReads.set(initializer, read);
  if (trace.possibleDefaults.has(initializer)) queueDefaults([value], read.owner, trace);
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
  for (const given of assignedOrigins(declaration, at, deep))
    sources.push({ node: given.value, deep: part || given.keys.length > 0 });
  if (!isIdentifier(declaration.name)) {
    for (const origin of bindingDefaultOrigins(declaration, at.text))
      if (deep || !origin.rest) sources.push(elementSource(origin.value, deep || origin.deep));
  }
  return withMemberSources(at, deep, sources);
}

/** A deep read may reach any member, including one written through a descendant path. */
function withMemberSources(
  at: Identifier,
  deep: boolean,
  sources: Source[],
  reached: Reached = 'none',
): Step {
  if (deep) {
    for (const given of membersGiven(at)) sources.push({ node: given.value, deep: true });
  }
  return { sources, reached };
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
  const reflected = path === 'Reflect.construct' && isCallExpression(call);
  if (path !== undefined && (!deep || !reflected))
    return nativeHands(call, path, deep) ? onTo(handedSources(call)) : NONE;
  const construction =
    deep && (reflected || isNewExpression(call)) ? invocationsOf(call, callees)[0] : undefined;
  if (construction !== undefined) addConstructedFields(call, construction, trace);
  const resolved = construction?.resolved ?? callees.functionsOf(call.expression, []);
  return callAnswerStep(
    call,
    {
      ...resolved,
      unread: resolved.unread || construction !== undefined,
      handed: handedSources(call, construction, reflected),
      construction,
    },
    deep,
    trace,
  );
}

/** A written answer and unread callees may each contribute an origin at the same call. */
function callAnswerStep(
  call: Node,
  {
    functions,
    unread,
    handed,
    construction,
  }: Resolved & {
    readonly handed: readonly Source[];
    readonly construction?: Invocation | undefined;
  },
  deep: boolean,
  trace: Trace,
): Step {
  let hands = unread;
  for (const fn of functions) {
    const self = fn === trace.answer && isCallExpression(call) && callsSelf(call, fn);
    const defaults = callParameterDefaults(fn, call, construction);
    const reached = answered(fn, deep, trace, { self, defaults });
    if (reached === 'formal') return FORMAL;
    hands ||= reached === 'own';
  }
  return hands ? onTo(handed) : NONE;
}

/** A tag receives the template strings, its substitutions and a member tag's receiver. */
function tagStep(tag: TaggedTemplateExpression, deep: boolean, trace: Trace): Step {
  const { callees } = trace.proof;
  const path = callees.nativePathOf(tag.tag);
  if (path !== undefined && (path === 'String.raw' || freshNative(path))) return NONE;
  const invocation = taggedInvocation(tag, callees);
  const handed = handedSources(tag, invocation);
  return path === undefined
    ? callAnswerStep(tag, { ...invocation.resolved, handed }, deep, trace)
    : onTo(handed);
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
  const defaults = applicableParameterDefaults(ctor, () => inputs);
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
  addFieldSources(made, fields, scopes, trace);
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
  trace: Trace,
): void {
  for (const { owner = made, value, fromDefault } of fields) {
    if (fromDefault !== undefined) {
      registerDefaultRead(fromDefault, value, owner, trace);
      continue;
    }
    const sources = scopes.get(owner) ?? [];
    sources.push(elementSource(value));
    scopes.set(owner, sources);
  }
}

/**
 * Whether what `call`, of the language's `path`, answers may be what it is handed, or hold it: a
 * call's, but a new answer's (`freshNative`); a construction's at a member, or a `Proxy`'s.
 */
function nativeHands(call: CallExpression | NewExpression, path: string, deep: boolean): boolean {
  return isNewExpression(call) ? deep || path === 'Proxy' : !freshNative(path);
}

/** What `fn`'s answers — `deep`, what they hold — reach. */
function answered(
  fn: Node,
  deep: boolean,
  trace: Trace,
  {
    self = false,
    defaults = [],
  }: { readonly self?: boolean; readonly defaults?: readonly Expression[] } = {},
): Reached {
  const { proof } = trace;
  const { active, complete } = deep ? proof.deep : proof.shallow;
  if (active.has(fn)) {
    if (self && freshRecursiveAnswers(fn, deep)) return 'none';
    // Keep possible forwarding without another frame, but don't record it as a complete proof.
    proof.recursiveFallbacks += 1;
    return defaults.some((value) => !framedQuietData(value)) ? 'formal' : 'own';
  }
  const summaries = complete.get(fn) ?? new Map<string, Reached>();
  const selected = defaults.map((value) => value.pos).join(',');
  const cached = summaries.get(selected);
  if (cached !== undefined) return cached;
  const { recursiveFallbacks } = proof;
  active.add(fn);
  try {
    const answers = answersOf(fn).map((node) => ({ node, deep }));
    const result = traced(answers, fn, proof, defaults);
    // A fallback anywhere below this answer may make its result depend on the active callers.
    if (recursiveFallbacks === proof.recursiveFallbacks) {
      summaries.set(selected, result);
      complete.set(fn, summaries);
    }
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
