import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isCatchClause,
  isClassDeclaration,
  isConditionalExpression,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isParameterDeclaration,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  isYieldExpression,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
  type TaggedTemplateExpression,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { thisOwner } from './class-member-entries.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import {
  basesOf,
  type Constructible,
  constructorOf,
  type ConstructorLike,
  instanceFields,
  isConstructible,
  superCalls,
} from './instance-fields.ts';
import { answersOf } from './kept-code.ts';
import { boundAnswerInputs } from './write-bound-answers.ts';
import { frameInto } from './write-call-frames.ts';
import { returnedClosureOrigins } from './write-closure-answers.ts';
import { framedFormalValues } from './write-collection-helpers.ts';
import {
  applicableParameterDefaults,
  bindingDefaultOrigins,
  callParameterDefaults,
  type ConstructedInstance,
  type Construction,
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
import { getterReceiverSources, instanceGetterOrigins } from './write-instance-accessor-sources.ts';
import { type GetterRead, instanceGetterRead } from './write-instance-getter-reads.ts';
import { mapperAnswerSources } from './write-mapper-answers.ts';
import { nativeCallbackAnswers } from './write-native-callback-answers.ts';
import {
  addFieldSources,
  assignedOrigins,
  collectionSource,
  followSources,
  visitedSource,
  elementSource,
  handedSources,
  literalSources,
  operandSources,
  setterInputSources,
  type Source,
  type SourceVisits,
} from './write-origin-values.ts';
import {
  type AnswerContext,
  type AnswerProof,
  callsSelf,
  type Reached,
  readAnswer,
} from './write-recursive-answers.ts';
import { constructorBindingSources, staticReadSources } from './write-static-reads.ts';
import { bindingGetterRead, variableSources, withMemberSources } from './write-variable-origins.ts';

/**
 * Whether what a write through a name lands in may be what a formal holds (`write-handed-climb.ts`),
 * read back through every value the name may take: its initializer, what code assigns it, what a
 * pattern or a loop takes it from, a branch of a condition, what a call answers.
 */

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

/** Sources read together, in the receiver and parameter scope of a field's initializer if any. */
interface ScopedSources {
  readonly owner: Node | undefined;
  readonly sources: readonly Source[];
}

interface Proof extends AnswerProof {
  readonly callees: Callees;
}

/** Each answer keeps its own pending field origins and visits each construction once. */
interface Trace {
  readonly proof: Proof;
  readonly answer: Node | undefined;
  readonly answerDefaults: ReadonlySet<Expression>;
  readonly instances: Map<Constructible, Map<Constructible, ConstructedInstance | null>>;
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
    shallow: { active: new Map(), complete: new Map() },
    deep: { active: new Map(), complete: new Map() },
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
  const raw: readonly [SourceVisits, SourceVisits] = [new Map(), new Map()];
  const settled: readonly [SourceVisits, SourceVisits] = [new Map(), new Map()];
  const pending = [...sources];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = unwrapped(each.node);
    const modes = each.awaited === true ? settled : raw;
    const seen = each.deep ? modes[1] : modes[0];
    if (visitedSource(seen, each, at)) continue;
    const step = stepOf(at, each, owner, trace);
    if (step.reached === 'formal') return step.reached;
    if (step.reached === 'own') reached = step.reached;
    followSources(pending, step.sources, each);
  }
  return reached;
}

/** The step on to `sources`. */
function onTo(sources: readonly Source[]): Step {
  return { sources, reached: 'none' };
}

/** What `at`, a value a function answers or what a constructed field holds, is or holds next. */
function stepOf(at: Expression, source: Source, field: Node | undefined, trace: Trace): Step {
  const { deep, receiver } = source;
  if (isIdentifier(at)) return namedStep(at, source, field, trace);
  const lookup = instanceGetterRead(at, trace.proof.callees, receiver, trace.answer);
  const result =
    getterOrigins(lookup, deep, trace) ??
    mapperAnswerSources(at, deep, trace.proof.callees) ??
    returnedClosureOrigins(at, source, trace.proof.callees) ??
    nativeCallbackAnswers(at, source, trace.proof.callees, (fn, context, value) => {
      if (value === undefined) return answered(fn, deep, trace, context);
      const selected = {
        node: value,
        deep,
        awaited: context.awaited,
        ...(context.receiver !== undefined && { receiver: context.receiver }),
      };
      return traced([selected], fn, trace.proof, context.defaults);
    });
  if (result !== undefined) return result;
  const instance = getterReceiverSources(at, deep, receiver, trace.answer);
  if (instance !== undefined) return onTo(instance);
  const statics = staticReadSources(at, deep, receiver);
  if (statics !== undefined) return onTo(statics);
  if (at.kind === SyntaxKind.ThisKeyword || at.kind === SyntaxKind.SuperKeyword)
    return scopedStep(thisOwner(at), field, trace.answer);
  if (isCallExpression(at) || isNewExpression(at)) return callStep(at, source, trace);
  if (isTaggedTemplateExpression(at)) return tagStep(at, deep, trace, receiver);
  return composedStep(at, source, trace);
}

function getterOrigins(
  lookup: GetterRead | undefined,
  deep: boolean,
  trace: Trace,
): Step | undefined {
  return instanceGetterOrigins(
    lookup,
    deep,
    trace.proof.callees,
    (fn, actual) => answered(fn, deep, trace, { receiver: actual }) === 'formal',
  );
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
function composedStep(at: Expression, { deep, awaited }: Source, trace: Trace): Step {
  if (isConditionalExpression(at))
    return onTo([
      { node: at.whenTrue, deep, awaited },
      { node: at.whenFalse, deep, awaited },
    ]);
  if (isBinaryExpression(at)) return onTo(operandSources(at, deep, awaited));
  if (isAwaitExpression(at)) return onTo([{ node: at.expression, deep, awaited: true }]);
  // What a generator is sent is what code that runs it hands it.
  if (isYieldExpression(at)) return FORMAL;
  if (!deep) return NONE;
  const held = literalSources(at, (getter) => answered(getter, true, trace) === 'formal');
  return held === undefined ? FORMAL : onTo(held);
}

/** What a name may be or hold, including the members assigned on a declared function. */
function namedStep(at: Identifier, source: Source, field: Node | undefined, trace: Trace): Step {
  const { deep } = source;
  const binding = frameDeclarationOf(at);
  // `arguments` holds what a call hands the function.
  if (binding === undefined) return at.text === 'arguments' ? FORMAL : NONE;
  if (isParameterDeclaration(binding)) return parameterStep(binding, at, { source, field }, trace);
  if (isVariableDeclaration(binding)) return variableStep(binding, at, source, trace);
  if (isClassDeclaration(binding)) return onTo(constructorBindingSources(binding, deep));
  if (!isFunctionDeclaration(binding)) return NONE;
  const replacements = assignedOrigins(binding, at, deep).map(({ value, keys }) =>
    elementSource(value, deep || keys.length > 0),
  );
  return withMemberSources(at, source, replacements);
}

function parameterStep(
  parameter: ParameterDeclaration,
  at: Identifier,
  { source, field }: { readonly source: Source; readonly field: Node | undefined },
  trace: Trace,
): Step {
  const { deep } = source;
  const collectionFrame = source.collectionFrame ?? undefined;
  const inputs =
    collectionFrame === undefined || frameInto(collectionFrame, parameter.parent) === undefined
      ? setterInputSources(parameter, at.text, source)
      : framedFormalValues(at, collectionFrame, deep).map((each) => collectionSource(each, deep));
  const reached =
    inputs === undefined ? scopedStep(parameter.parent, field, trace.answer).reached : 'none';
  if (reached === 'formal') return FORMAL;
  const constructorField = parameter.parent === field;
  const part = deep || constructorField || !isIdentifier(parameter.name);
  const sources = assignedOrigins(parameter, at, deep).map(({ value, keys }) =>
    elementSource(value, part || keys.length > 0),
  );
  if (inputs !== undefined) sources.push(...inputs);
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
  return withMemberSources(at, source, sources, reached);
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
function variableStep(
  declaration: VariableDeclaration,
  at: Identifier,
  source: Source,
  trace: Trace,
): Step {
  const { deep, receiver } = source;
  const { parent } = declaration;
  if (isCatchClause(parent) || loopAssigned(declaration)) return FORMAL;
  const loop = parent.parent;
  if (isForOfStatement(loop) && loop.initializer === parent)
    return onTo([{ node: loop.expression, deep: true }]);
  if (isForInStatement(loop) && loop.initializer === parent) return NONE;
  const lookup = bindingGetterRead(declaration, at.text, trace.proof.callees, {
    receiver,
    answer: trace.answer,
  });
  const getter = getterOrigins(lookup, deep, trace);
  if (getter?.reached === 'formal') return getter;
  return withMemberSources(at, source, variableSources(declaration, at, source, getter?.sources));
}

/**
 * What a call answers may be: what the functions it runs answer, and what it hands them — the
 * callee's receiver and its arguments — where they answer a formal or `this` of their own, or may
 * be code the compile does not read, or one of the language's whose answer is not new. What a
 * construction makes can hold what it is handed or what its source code installs in fields.
 * A constructor's answer can replace the new instance. A module's namespace holds none.
 */
function callStep(
  call: CallExpression | NewExpression,
  { deep, receiver, awaited }: Source,
  trace: Trace,
): Step {
  if (call.expression.kind === SyntaxKind.ImportKeyword) return NONE;
  const { callees } = trace.proof;
  const path = callees.nativePathOf(call.expression);
  const reflected = path === 'Reflect.construct' && isCallExpression(call);
  if (path !== undefined && (!deep || !reflected))
    return nativeHands(call, path, deep) ? onTo(handedSources(call)) : NONE;
  const bound = !reflected && isCallExpression(call) ? boundAnswerInputs(call, callees) : undefined;
  if (bound !== undefined)
    return callAnswerStep(call, { ...bound, receiver, awaited }, deep, trace);
  const construction =
    deep && (reflected || isNewExpression(call)) ? invocationsOf(call, callees)[0] : undefined;
  if (construction !== undefined) addConstructedFields(call, construction, trace);
  const resolved = construction?.resolved ?? callees.functionsOf(call.expression, []);
  return callAnswerStep(
    call,
    {
      ...resolved,
      awaited,
      unread: resolved.unread || construction !== undefined,
      handed: handedSources(call, construction, reflected),
      inputs: construction === undefined ? undefined : () => constructionInputs(call, construction),
      receiver,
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
    inputs,
    receiver,
    awaited,
  }: Resolved & {
    readonly awaited?: boolean | undefined;
    readonly handed: readonly Source[];
    readonly inputs?: (() => ConstructorInputs) | undefined;
    readonly receiver?: Source['receiver'];
  },
  deep: boolean,
  trace: Trace,
): Step {
  let hands = unread;
  for (const fn of functions) {
    const self = fn === trace.answer && isCallExpression(call) && callsSelf(call, fn);
    const defaults = callParameterDefaults(fn, call, inputs);
    const lexical =
      receiver !== undefined && isArrowFunction(fn) && thisOwner(fn) === thisOwner(call)
        ? receiver
        : undefined;
    const reached = answered(fn, deep, trace, { self, defaults, receiver: lexical, awaited });
    if (reached === 'formal') return FORMAL;
    hands ||= reached === 'own';
  }
  return hands ? onTo(handed) : NONE;
}

/** A tag receives the template strings, its substitutions and a member tag's receiver. */
function tagStep(
  tag: TaggedTemplateExpression,
  deep: boolean,
  trace: Trace,
  receiver: Source['receiver'],
): Step {
  const { callees } = trace.proof;
  const path = callees.nativePathOf(tag.tag);
  if (path !== undefined && (path === 'String.raw' || freshNative(path))) return NONE;
  const invocation = taggedInvocation(tag, callees);
  const handed = handedSources(tag, invocation);
  return path === undefined
    ? callAnswerStep(tag, { ...invocation.resolved, handed, receiver }, deep, trace)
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
  { ctor, defaultFields }: ConstructedInstance,
  inputs: ConstructorInputs,
  trace: Trace,
): void {
  if (ctor === undefined) return;
  const defaults = applicableParameterDefaults(ctor, () => inputs);
  for (const value of defaults) {
    const fields = defaultFields.get(value);
    if (fields !== undefined) {
      trace.pending.push({ owner: ctor, sources: fields });
      defaultFields.delete(value);
    }
    if (trace.possibleDefaults.has(value)) continue;
    trace.possibleDefaults.add(value);
    const read = trace.defaultReads.get(value);
    if (read !== undefined) queueDefaults(read.values, read.owner, trace);
  }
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
  const pending: Construction[] = roots.map((made) => ({ made, receiver: made, inputs }));
  const scopes = new Map<Node, Source[]>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    pending.push(...visitConstruction(next, scopes, trace));
  }
  for (const [owner, sources] of scopes) trace.pending.push({ owner, sources });
}

/** A declaration's fields are read once, with new argument sites adding possible defaults. */
function visitConstruction(
  construction: Construction,
  scopes: Map<Node, Source[]>,
  trace: Trace,
): readonly Construction[] {
  const { receiver, inputs } = construction;
  const instance = readInstance(construction, scopes, trace);
  if (instance === null || instance.sites.has(inputs.site)) return [];
  instance.sites.add(inputs.site);
  const { bases, supplied } = instance;
  noteConstructorDefaults(instance, inputs, trace);
  if (supplied.length > 0 && instance.sites.size > 1) return [];
  const forwarded = supplied.length > 0 ? supplied : [inputs];
  return bases.flatMap((base) =>
    forwarded.map((given) => ({ made: base, receiver, inputs: given })),
  );
}

/** Capture a declaration's lexical field and `super` sources only once per answer. */
function readInstance(
  { made, receiver }: Construction,
  scopes: Map<Node, Source[]>,
  trace: Trace,
): ConstructedInstance | null {
  const instances =
    trace.instances.get(receiver) ?? new Map<Constructible, ConstructedInstance | null>();
  trace.instances.set(receiver, instances);
  const known = instances.get(made);
  if (known !== undefined) return known;
  const fields = instanceFields(made, receiver);
  if (fields === undefined) {
    instances.set(made, null);
    return null;
  }
  const defaultFields = addFieldSources(made, fields, scopes);
  const ctor = constructorOf(made);
  if (ctor !== undefined && made !== receiver) queueBaseReplacement(ctor, trace);
  const bases = basesOf(made);
  const supplied =
    bases === undefined || ctor === undefined
      ? []
      : superCalls(ctor).map((call) => superInputs(call, ctor, trace));
  const instance = {
    ctor,
    bases: bases?.constructibles ?? [],
    supplied,
    defaultFields,
    sites: new Set<Node>(),
  };
  instances.set(made, instance);
  return instance;
}

/** A base's possible replacement object becomes the derived receiver when its construction returns. */
function queueBaseReplacement(ctor: ConstructorLike, trace: Trace): void {
  const sources = answersOf(ctor).map((value) => elementSource(value));
  if (sources.length > 0) trace.pending.push({ owner: ctor, sources });
}

/**
 * Whether what `call`, of the language's `path`, answers may be what it is handed, or hold it: a
 * call's, but a new answer's (`freshNative`); a construction's at a member, or a `Proxy`'s.
 */
function nativeHands(call: CallExpression | NewExpression, path: string, deep: boolean): boolean {
  return isNewExpression(call) ? deep || path === 'Proxy' : !freshNative(path);
}

/** What `fn`'s answers reach, in its own lexical scope. */
function answered(fn: Node, deep: boolean, trace: Trace, context: AnswerContext = {}): Reached {
  return readAnswer(fn, deep, { ...context, proof: trace.proof }, (answers, defaults) =>
    traced(answers, fn, trace.proof, defaults),
  );
}
