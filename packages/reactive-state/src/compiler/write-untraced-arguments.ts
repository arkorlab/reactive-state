import {
  type BindingName,
  type CallExpression,
  type Expression,
  type Identifier,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isTypeNode,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
  type TaggedTemplateExpression,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { containedFunctionSources } from './cross-functions.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments, framedUnresolvedCall } from './framed-native-arguments.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { handedValues } from './generator-yields.ts';
import { answersOf } from './kept-code.ts';
import { nativeArgumentAt, nativeSpliceArguments } from './native-call-arguments.ts';
import { bindingIdentifiers, readsBinding } from './scope.ts';
import { assignArguments } from './write-assign-members.ts';
import { branchArms } from './write-branch-arms.ts';
import { type CallFrame, frameInto, framesKey } from './write-call-frames.ts';
import {
  assignedTo,
  declaringOf,
  type Imported,
  initializedBy,
  type Variable,
} from './write-declarations.ts';
import { formalArguments } from './write-return-arguments.ts';
import { givenValue } from './write-untraced-answers.ts';

/**
 * What the arguments of a call whose callee has an untraced answer (`untracedAnswer`) may supply
 * to that answer: the arguments themselves, native collection inputs they wrap, formals they read
 * from outer followed frames, and the answers of callables they hand.
 */

export interface UntracedValue {
  readonly value: Expression;
  readonly frames?: CallFrame | undefined;
}

export interface UntracedImport {
  readonly imported: Imported;
  readonly path: readonly string[];
  readonly from: string;
}

export interface UntracedArguments {
  readonly values: readonly UntracedValue[];
  readonly imports: readonly UntracedImport[];
}

const COLLECTION_CONSTRUCTORS: ReadonlySet<string> = new Set([
  'Map',
  'Set',
  'WeakMap',
  'WeakRef',
  'WeakSet',
]);
const COLLECTION_MUTATORS: ReadonlySet<string> = new Set([
  'add',
  'fill',
  'push',
  'set',
  'splice',
  'unshift',
]);
const BORROWED_MAP_SETTERS = new Set(['Map.prototype.set', 'WeakMap.prototype.set']);
const BORROWED_SINGLE_VALUE = new Set([
  'Array.prototype.fill',
  'Set.prototype.add',
  'WeakSet.prototype.add',
]);
const BORROWED_SPLICE = new Set(['Array.prototype.splice']);
const BORROWED_MUTATORS = new Set([
  ...BORROWED_MAP_SETTERS,
  ...BORROWED_SINGLE_VALUE,
  ...BORROWED_SPLICE,
  'Array.prototype.push',
  'Array.prototype.unshift',
]);
const MEMBER_WRITE_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

interface CollectionWrite {
  readonly receiver: Expression;
  readonly values: readonly Expression[];
}

interface CollectionCall extends CollectionWrite {
  readonly returnsReceiver: boolean;
}

interface BorrowedArguments {
  readonly args: readonly Expression[] | undefined;
  readonly applied?: Expression | undefined;
}

interface IndexedWrite {
  readonly order: number;
  readonly values: readonly Expression[];
}

interface MutationIndex {
  readonly aliases: ReadonlyMap<Node, readonly Node[]>;
  readonly writes: ReadonlyMap<Node, readonly IndexedWrite[]>;
}

const PATTERN_NAMES = new WeakMap<BindingName, ReadonlyMap<string, Identifier>>();
const MUTATION_INDEX = new WeakMap<Node, MutationIndex>();
const BORROWED_INPUTS = new WeakMap<CallExpression, CollectionCall | null>();

/** What a source callable handed inside an argument may answer at the call's await boundary. */
function callableBodyAnswers(fn: Node, awaited: boolean): readonly Expression[] {
  const callable = fn as Node & {
    readonly asteriskToken?: Node;
    readonly modifiers?: readonly Node[];
  };
  if (callable.asteriskToken !== undefined) return [];
  const asyncFn =
    callable.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true;
  return !awaited && asyncFn ? [] : answersOf(fn);
}

/** The declared identifier of a binding read, including one name in a pattern. */
function boundName(variable: Variable, read: Identifier): Identifier | undefined {
  if (isIdentifier(variable.name)) return variable.name;
  let names = PATTERN_NAMES.get(variable.name);
  if (names === undefined) {
    names = new Map(bindingIdentifiers(variable.name).map((name) => [name.text, name]));
    PATTERN_NAMES.set(variable.name, names);
  }
  return names.get(read.text);
}

/** The lexical bindings an expression may read. */
function* bindingReads(node: Expression): Iterable<Identifier> {
  for (const each of runtimeReads(node)) {
    const variable = declaringOf(each)?.variable;
    const bound = variable === undefined ? undefined : boundName(variable, each);
    if (bound !== undefined && bound !== each) yield bound;
  }
}

/** The runtime binding reads in a subtree, in their original syntax order. */
function* runtimeReads(node: Node): Iterable<Identifier> {
  const pending = [node];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeNode(each)) continue;
    if (isIdentifier(each) && readsBinding(each)) yield each;
    const children: Node[] = [];
    each.forEachChild((child) => {
      children.push(child);
    });
    pending.push(...children.toReversed());
  }
}

/** Link every input binding to the name to which this expression can give its collection. */
function indexSource(source: Expression, aliases: Map<Node, Node[]>): void {
  const bindings = new Set(bindingReads(source));
  for (const binding of bindings) {
    const derived = aliases.get(binding);
    if (derived === undefined) aliases.set(binding, [source]);
    else derived.push(source);
  }
}

const COLLECTION_SOURCES = new WeakMap<Identifier, readonly Expression[]>();

/** A binding's selected initializer and assignments, keeping an unread source whole. */
function collectionSources(
  declaration: VariableDeclaration,
  bound: Identifier,
): readonly Expression[] {
  let values = COLLECTION_SOURCES.get(bound);
  if (values === undefined) {
    const sources = [initializedBy(declaration, bound), assignedTo(declaration, bound)];
    const found = new Set<Expression>();
    for (const givens of sources)
      for (const given of givens) found.add(givenValue(given) ?? given.value);
    values = [...found];
    COLLECTION_SOURCES.set(bound, values);
  }
  return values;
}

/** Each selected input links only its aliases. Scan a shared unread input once for the pattern. */
function indexAlias(declaration: VariableDeclaration, aliases: Map<Node, Node[]>): void {
  for (const name of bindingIdentifiers(declaration.name)) {
    for (const source of collectionSources(declaration, name)) {
      const targets = aliases.get(source);
      if (targets === undefined) {
        aliases.set(source, [name]);
        indexSource(source, aliases);
      } else targets.push(name);
    }
  }
}

/** A proven native array method retains only its possible insertion arguments. */
function collectionMethodInputs(
  call: CallExpression,
  receiver: Expression,
  method: string,
): readonly Expression[] {
  if (
    (method === 'fill' || method === 'splice') &&
    framedWrittenArray(receiver, true) !== undefined
  ) {
    return method === 'fill'
      ? nativeArgumentAt(call, call.arguments, 0)
      : argumentValues(nativeSpliceArguments(call.arguments));
  }
  return argumentValues(call.arguments);
}

/** A spread itself carries the possible values of an unresolved argument list. */
function argumentValues(given: readonly Expression[]): readonly Expression[] {
  return given.map((each) => (isSpreadElement(each) ? each.expression : each));
}

/** A borrowed native mutator stores the method's inputs on its explicit receiver. */
function borrowedWrite(
  call: CallExpression,
  target: Expression,
  receiver: Expression,
  input: BorrowedArguments,
): CollectionCall {
  const map = framedNativeConstructor(target, BORROWED_MAP_SETTERS);
  const returnsReceiver = map || framedNativeConstructor(target, BORROWED_SINGLE_VALUE);
  const { args, applied } = input;
  if (args === undefined) {
    return { receiver, values: applied === undefined ? [] : [applied], returnsReceiver };
  }
  const slots = map ? [0, 1] : [0];
  if (returnsReceiver) {
    const values = slots.flatMap((slot) => nativeArgumentAt(call, args, slot));
    return { receiver, values, returnsReceiver };
  }
  const inserted = framedNativeConstructor(target, BORROWED_SPLICE)
    ? nativeSpliceArguments(args)
    : args;
  return { receiver, values: argumentValues(inserted), returnsReceiver };
}

/** Resolve native call/apply arguments, keeping an unresolved applied list whole. */
function borrowedCollectionInputs(
  call: CallExpression,
  target: Expression,
): CollectionCall | undefined {
  const native = framedNativeArguments(call, BORROWED_MUTATORS);
  if (native === undefined) {
    const unresolved = framedUnresolvedCall(call, BORROWED_MUTATORS);
    return unresolved === undefined
      ? undefined
      : borrowedWrite(call, target, unresolved.receiver, unresolved);
  }
  const slot = globalPathOf(unwrapped(call.expression))?.join('.') === 'Reflect.apply' ? 1 : 0;
  const receiver = framedArgumentPrefix(call, call.arguments, slot + 1, false).values[slot];
  if (receiver === undefined) return undefined;
  return borrowedWrite(call, native.target, receiver, native);
}

/** A native copy keeps the possible contents of each source on its destination. */
function copiedCollectionInputs(
  call: CallExpression,
  callee: Expression,
): CollectionCall | undefined {
  const given =
    assignArguments(call) ??
    (globalPathOf(callee)?.join('.') === 'Object.assign' ? call.arguments : []);
  const [receiver, ...sources] = given;
  if (receiver === undefined || isSpreadElement(receiver)) return undefined;
  return { receiver, values: argumentValues(sources), returnsReceiver: true };
}

/** The receiver and the arguments of a mutating collection call. */
function mutatorCallInputs(call: CallExpression): CollectionCall | undefined {
  const callee = unwrapped(call.expression);
  const method = frameMemberName(callee);
  if (method === 'assign' || method === 'call' || method === 'apply' || isIdentifier(callee)) {
    const copied = copiedCollectionInputs(call, callee);
    if (copied !== undefined) return copied;
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  if (method === 'call' || method === 'apply') {
    const known = BORROWED_INPUTS.get(call);
    if (known !== undefined) return known ?? undefined;
    const borrowed = borrowedCollectionInputs(call, callee.expression);
    BORROWED_INPUTS.set(call, borrowed ?? null);
    return borrowed;
  }
  if (method === undefined || !COLLECTION_MUTATORS.has(method)) return undefined;
  return {
    receiver: callee.expression,
    values: collectionMethodInputs(call, callee.expression, method),
    returnsReceiver: method === 'set' || method === 'add' || method === 'fill',
  };
}

/** The receiver and right-hand value of a member write. */
function memberWriteInputs(node: Node): CollectionWrite | undefined {
  if (!isBinaryExpression(node) || !MEMBER_WRITE_OPERATORS.has(node.operatorToken.kind))
    return undefined;
  const left = unwrapped(node.left);
  return isPropertyAccessExpression(left) || isElementAccessExpression(left)
    ? { receiver: left.expression, values: [node.right] }
    : undefined;
}

/** Each scope's alias links and direct writes are read once, independent of the starting binding. */
function mutationIndex(scope: Node): MutationIndex {
  const known = MUTATION_INDEX.get(scope);
  if (known !== undefined) return known;
  const aliases = new Map<Node, Node[]>();
  const writes = new Map<Node, IndexedWrite[]>();
  const pending: Node[] = [scope];
  let order = 0;
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeNode(each)) continue;
    if (isVariableDeclaration(each)) indexAlias(each, aliases);
    const direct = isCallExpression(each) ? mutatorCallInputs(each) : memberWriteInputs(each);
    if (direct !== undefined && direct.values.length > 0) {
      indexWrite(direct, order, writes);
      order += 1;
    }
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  const index = { aliases, writes };
  MUTATION_INDEX.set(scope, index);
  return index;
}

/** Records one write for each binding its receiver reads. */
function indexWrite(
  direct: CollectionWrite,
  order: number,
  writes: Map<Node, IndexedWrite[]>,
): void {
  const entry = { order, values: direct.values };
  const bindings = new Set(bindingReads(direct.receiver));
  for (const binding of bindings) {
    const listed = writes.get(binding);
    if (listed === undefined) writes.set(binding, [entry]);
    else listed.push(entry);
  }
}

/** Collection inputs, traversing each reachable alias only once per scope and call frame. */
function mutatedCollectionInputs(
  variable: Variable,
  bound: Identifier,
  traced: Map<Node, Set<Node>>,
): readonly Expression[] {
  const scope = isParameterDeclaration(variable) ? variable.parent : variable.getSourceFile();
  const seen = traced.get(scope) ?? new Set<Node>();
  if (seen.has(bound)) return [];
  traced.set(scope, seen);
  const { aliases, writes } = mutationIndex(scope);
  const found = new Set<IndexedWrite>();
  const pending: Node[] = [bound];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    const ownWrites = writes.get(each);
    if (ownWrites !== undefined) for (const write of ownWrites) found.add(write);
    const derived = aliases.get(each);
    if (derived !== undefined) for (const alias of derived) pending.push(alias);
  }
  return [...found]
    .toSorted((left, right) => left.order - right.order)
    .flatMap((each) => each.values);
}

/** A collection chain retains its receiver and the inputs its mutator can store. */
function chainedCollectionInputs(call: CallExpression): readonly Expression[] {
  const write = mutatorCallInputs(call);
  return write?.returnsReceiver === true ? [write.receiver, ...write.values] : [];
}

/**
 * Native collection constructor and mutator inputs that `heldByValue` leaves wrapped; of a branching
 * value, `flag ? new Map(…) : new Map(…)`, those of each arm.
 */
function collectionInputs(value: Expression, traced: Map<Node, Set<Node>>): readonly Expression[] {
  const arms = branchArms(value);
  if (arms !== undefined) return arms;
  if (isNewExpression(value) && framedNativeConstructor(value.expression, COLLECTION_CONSTRUCTORS))
    return (value.arguments ?? []).map((each) => (isSpreadElement(each) ? each.expression : each));
  if (isCallExpression(value)) return chainedCollectionInputs(value);
  if (!isIdentifier(value)) return [];
  const variable = declaringOf(value)?.variable;
  if (variable === undefined) return [];
  const bound = boundName(variable, value);
  if (bound === undefined) return [];
  if (isParameterDeclaration(variable)) return mutatedCollectionInputs(variable, bound, traced);
  if (!isVariableDeclaration(variable)) return [];
  return [
    ...collectionSources(variable, bound),
    ...mutatedCollectionInputs(variable, bound, traced),
  ];
}

/** What a single formal identifier read inside an argument stands for in `frames`. */
function formalActualsOf(name: Identifier, frames: CallFrame): readonly UntracedValue[] {
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isParameterDeclaration(variable)) return [];
  const frame = frameInto(frames, variable.parent);
  if (frame === undefined) return [];
  const actuals = formalArguments(variable.parent, { name, path: [], elements: false }, frame.call);
  return actuals.map((actual) => ({ value: actual.value, frames: frame.outer }));
}

/** Outer-frame actuals for any followed formal read anywhere inside `node`. */
function formalInputs(node: Node, frames: CallFrame | undefined): readonly UntracedValue[] {
  if (frames === undefined) return [];
  const found: UntracedValue[] = [];
  for (const each of runtimeReads(node)) found.push(...formalActualsOf(each, frames));
  return found;
}

/** Source and imported callables in `value`, including methods of constructed source classes. */
function callableSourcesOf(value: Expression): ReturnType<typeof containedFunctionSources> {
  const direct = containedFunctionSources(value);
  if (!isNewExpression(value)) return direct;
  const constructed = containedFunctionSources(value.expression);
  return {
    functions: [...direct.functions, ...constructed.functions],
    imports: [...direct.imports, ...constructed.imports],
  };
}

/** Enqueue unseen callable answers and record unseen callable import edges from `at`. */
function recordCallableSources(
  at: Expression,
  frames: CallFrame | undefined,
  awaited: boolean,
  state: {
    readonly pending: UntracedValue[];
    readonly imports: UntracedImport[];
    readonly seenFunctions: Map<Node, Set<string>>;
    readonly seenImports: Set<string>;
  },
): void {
  const from = at.getSourceFile().fileName;
  const sources = callableSourcesOf(at);
  for (const edge of sources.imports) {
    const key = JSON.stringify([from, edge.imported, edge.path]);
    if (state.seenImports.has(key)) continue;
    state.seenImports.add(key);
    state.imports.push({ ...edge, from });
  }
  const chain = JSON.stringify(framesKey(frames));
  for (const fn of sources.functions) {
    const seen = state.seenFunctions.get(fn) ?? new Set<string>();
    if (seen.has(chain)) continue;
    state.seenFunctions.set(fn, seen.add(chain));
    state.pending.push(...callableBodyAnswers(fn, awaited).map((value) => ({ value, frames })));
  }
}

/** Every value and callable import an invocation's arguments may supply to an untraced answer. */
export function untracedArguments(
  call: CallExpression | TaggedTemplateExpression,
  awaited: boolean,
  frames?: CallFrame,
): UntracedArguments {
  const pending: UntracedValue[] = handedValues(call).map((value) => ({ value, frames }));
  const seenValues = new Set<string>();
  const seenFunctions = new Map<Node, Set<string>>();
  const seenImports = new Set<string>();
  const mutations = new Map<string, Map<Node, Set<Node>>>();
  const values: UntracedValue[] = [];
  const imports: UntracedImport[] = [];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const at = unwrapped(item.value);
    const from = at.getSourceFile().fileName;
    const chain = framesKey(item.frames);
    const key = JSON.stringify([from, at.pos, at.end, chain]);
    if (seenValues.has(key)) continue;
    seenValues.add(key);
    values.push({ value: at, frames: item.frames });
    const frame = JSON.stringify(chain);
    const traced = mutations.get(frame) ?? new Map<Node, Set<Node>>();
    mutations.set(frame, traced);
    pending.push(
      ...collectionInputs(at, traced).map((value) => ({ value, frames: item.frames })),
      ...formalInputs(at, item.frames),
    );
    recordCallableSources(at, item.frames, awaited, {
      pending,
      imports,
      seenFunctions,
      seenImports,
    });
  }
  return { values, imports };
}
