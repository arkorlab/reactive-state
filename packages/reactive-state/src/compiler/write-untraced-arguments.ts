import {
  type BindingName,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isForOfStatement,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  isTypeNode,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
  type TaggedTemplateExpression,
  type VariableDeclaration,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { containedFunctionSources } from './cross-functions.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { assignmentPatternDefault } from './framed-assignment-patterns.ts';
import { framedOpposingBranches, framedPossibleBranch } from './framed-branches.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { patternMemberWrites } from './framed-pattern-members.ts';
import { patternSourceValues } from './framed-selected-sources.ts';
import {
  constantInitializer,
  framedNativeConstructor,
  framedSourceValues,
  nativeClone,
} from './framed-sources.ts';
import { repeatedFrameRead } from './framed-writes.ts';
import { handedValues } from './generator-yields.ts';
import { immediateBody } from './immediate-body.ts';
import { parameterDefaultAt } from './input-defaults.ts';
import { answersOf } from './kept-code.ts';
import { argumentValues } from './native-call-arguments.ts';
import { bindingIdentifiers, readsBinding } from './scope.ts';
import { branchArms } from './write-branch-arms.ts';
import { type CallFrame, frameInto, framesKey } from './write-call-frames.ts';
import {
  type CollectionHelper,
  collectionHelpers,
  framedFormalValues,
  runsCollectionDefault,
} from './write-collection-helpers.ts';
import {
  framedValues,
  type IndexedWrite,
  type MutationIndex,
  type MutationTrace,
  mutationInputs,
  mutationTrace,
} from './write-collection-mutation-reads.ts';
import { mutatorCallInputs, nativeMutationValues } from './write-collection-mutators.ts';
import {
  assignedTo,
  declaringOf,
  type Imported,
  initializedBy,
  type Variable,
} from './write-declarations.ts';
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
const FRESH_COLLECTIONS = new Set([...COLLECTION_CONSTRUCTORS, 'Array']);
const MEMBER_WRITE_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

interface CollectionWrite {
  readonly receivers: readonly Expression[];
  readonly values: readonly Expression[];
  readonly mutator?: CallExpression;
}

const PATTERN_NAMES = new WeakMap<BindingName, ReadonlyMap<string, Identifier>>();
const MUTATION_INDEX = new WeakMap<Node, MutationIndex>();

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
  for (const each of runtimeReads(node, true)) {
    const variable = declaringOf(each)?.variable;
    const bound = variable === undefined ? undefined : boundName(variable, each);
    if (bound !== undefined && bound !== each) yield bound;
  }
}

/** Runtime reads in syntax order. A native clone allocates a separate container for alias reads. */
function* runtimeReads(node: Node, aliasesOnly = false): Iterable<Identifier> {
  const pending = [node];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeNode(each) || (aliasesOnly && nativeClone(each))) continue;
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

/** The receivers and possible inputs of collection mutators and member writes. */
function collectionWriteInputs(node: Node): readonly CollectionWrite[] {
  if (isCallExpression(node)) {
    const mutation = mutatorCallInputs(node);
    return mutation === undefined ? [] : [{ ...mutation, mutator: node }];
  }
  if (isForOfStatement(node)) return patternWriteInputs(node);
  if (!isBinaryExpression(node) || !MEMBER_WRITE_OPERATORS.has(node.operatorToken.kind)) return [];
  if (assignmentPatternDefault(node)) return [];
  const left = unwrapped(node.left);
  if (isArrayLiteralExpression(left) || isObjectLiteralExpression(left))
    return patternWriteInputs(node);
  return isPropertyAccessExpression(left) || isElementAccessExpression(left)
    ? [{ receivers: [left.expression], values: [node.right] }]
    : [];
}

/** Each pattern write follows the source selected for its member, retaining opaque sources whole. */
function patternWriteInputs(node: Node): readonly CollectionWrite[] {
  return patternMemberWrites(node).map(({ member, values }) => {
    return {
      receivers: [member.expression],
      values: values.flatMap((source) => patternSourceValues(source, node)),
    };
  });
}

/** Each scope's alias links and direct writes are read once, independent of the starting binding. */
function mutationIndex(scope: Node): MutationIndex {
  const known = MUTATION_INDEX.get(scope);
  if (known !== undefined) return known;
  const aliases = new Map<Node, Node[]>();
  const writes = new Map<Node, IndexedWrite[]>();
  const helpers = new Map<Node, CollectionHelper[]>();
  const pending: Node[] = [scope];
  let order = 0;
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeNode(each)) continue;
    if (isVariableDeclaration(each)) indexAlias(each, aliases);
    if (isCallExpression(each)) indexHelpers(each, helpers);
    for (const write of collectionWriteInputs(each)) indexWrite(write, order, writes);
    order += 1;
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  const index = { aliases, writes, helpers };
  MUTATION_INDEX.set(scope, index);
  return index;
}

/** Records one write for each binding its receiver reads. */
function indexWrite(
  direct: CollectionWrite,
  order: number,
  writes: Map<Node, IndexedWrite[]>,
): void {
  if (direct.values.length === 0) return;
  const { values, mutator } = direct;
  const entry = { order, values, ...(mutator !== undefined && { mutator }) };
  const bindings = new Set<Identifier>();
  for (const receiver of direct.receivers)
    for (const binding of bindingReads(receiver)) bindings.add(binding);
  for (const binding of bindings) {
    const listed = writes.get(binding);
    if (listed === undefined) writes.set(binding, [entry]);
    else listed.push(entry);
  }
}

/** A direct deep read retains native collection writes reached through lexical aliases and helpers. */
export function observedCollectionValues(
  read: Identifier,
  frames?: CallFrame,
): readonly UntracedValue[] {
  const binding = collectionBinding(read);
  if (binding === undefined) return [];
  const { holder, name } = binding;
  const bound = boundName(holder, name);
  if (bound === undefined) return [];
  const owner = executionOwner(read);
  const scopeOfRead = isParameterDeclaration(holder) ? holder.parent : holder.getSourceFile();
  if (isParameterDeclaration(holder) && frameInto(frames, scopeOfRead) === undefined) return [];
  const identity = (): CollectionIdentity => collectionIdentity(read);
  const reachable = (call: CallExpression, scope: Node, active: CallFrame | undefined): boolean => {
    if (!framedPossibleBranch(call)) return false;
    const frame = frameInto(active, scope);
    const fallback = frame === undefined ? undefined : parameterDefaultAt(call, scope);
    if (fallback !== undefined && !runsCollectionDefault(frame, fallback)) return false;
    if (scope !== scopeOfRead) return reachedHelperInput(call, scope);
    return (
      executionOwner(call) === owner &&
      ((call.end <= read.pos && !framedOpposingBranches(call, read, owner)) ||
        repeatedFrameRead(call, read, holder, owner))
    );
  };
  const trace = mutationTrace(mutationIndex, frames, {
    follows: (helper, scope, active) =>
      reachable(helper.call, scope, active) && compatibleCollection(helper.actual, identity()),
    values: ({ mutator, values }, scope, nativeArray, active) => {
      if (mutator === undefined || !reachable(mutator, scope, active)) return [];
      if (!matchingCollection(mutator, identity())) return [];
      const forwarded = isSourceFile(scope) ? undefined : nativeArray;
      return nativeMutationValues(mutator, values, forwarded);
    },
  });
  return mutationInputs({ bound, scope: scopeOfRead, frames }, trace);
}

const HELPER_ROOTS = new WeakMap<Node, ReadonlySet<Node>>();

/** A helper can write in a possible synchronous body or parameter initializer. */
function reachedHelperInput(call: CallExpression, scope: Node): boolean {
  if (executionOwner(call) !== scope || !isAnswering(scope) || scope.body === undefined)
    return false;
  let roots = HELPER_ROOTS.get(scope);
  if (roots === undefined) {
    const entered = new Set<Node>(scope.parameters);
    for (const node of immediateBody(scope.body, 'possible')) entered.add(node);
    roots = entered;
    HELPER_ROOTS.set(scope, roots);
  }
  for (let at: Node = call; at !== scope; at = at.parent) if (roots.has(at)) return true;
  return false;
}

/** Whole aliases keep the identifier of the selected pattern binding as well as its declaration. */
function collectionBinding(
  read: Identifier,
): { readonly holder: Variable; readonly name: Identifier } | undefined {
  const declared = declaringOf(read)?.variable;
  if (declared === undefined) return undefined;
  let holder = declared;
  let name = read;
  const seen = new Set<Variable>([holder]);
  for (;;) {
    const initializer = constantInitializer(name);
    const next = initializer === undefined ? undefined : unwrapped(initializer);
    if (next === undefined || !isIdentifier(next)) break;
    const target = declaringOf(next)?.variable;
    if (target === undefined || seen.has(target)) break;
    seen.add(target);
    holder = target;
    name = next;
  }
  return { holder, name };
}

interface CollectionIdentity {
  readonly known: ReadonlySet<Expression>;
  readonly unread: boolean;
}

const COLLECTION_IDENTITIES = new WeakMap<Expression, CollectionIdentity>();

/** Compare the identities at each use. A reassigned alias cannot reconnect known separate arrays. */
function matchingCollection(call: CallExpression, read: CollectionIdentity): boolean {
  if (read.unread) return true;
  return (
    mutatorCallInputs(call)?.receivers.some((receiver) => compatibleCollection(receiver, read)) ===
    true
  );
}

/** The written receiver and observed binding may own the same collection at these two uses. */
function compatibleCollection(receiver: Expression, read: CollectionIdentity): boolean {
  if (read.unread) return true;
  const target = collectionIdentity(receiver);
  return target.unread || [...target.known].some((value) => read.known.has(value));
}

function freshCollection(value: Expression): boolean {
  return (
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    nativeClone(value) ||
    (isNewExpression(value) && framedNativeConstructor(value.expression, FRESH_COLLECTIONS))
  );
}

function collectionIdentity(root: Expression): CollectionIdentity {
  const cached = COLLECTION_IDENTITIES.get(root);
  if (cached !== undefined) return cached;
  const known = new Set<Expression>();
  const seen = new Set<Expression>();
  const pending: (Expression | undefined)[] = [root];
  let unread = false;
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) {
      unread = true;
      continue;
    }
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (freshCollection(value)) {
      known.add(value);
      continue;
    }
    const sources = isIdentifier(value)
      ? collectionBindingValues(value)
      : framedSourceValues(value);
    if (sources === undefined || sources.length === 0) unread = true;
    else pending.push(...sources);
  }
  const identity = { known, unread: unread || known.size === 0 };
  COLLECTION_IDENTITIES.set(root, identity);
  return identity;
}

/** Each binding is read where that reference was evaluated, including a constant capture. */
function collectionBindingValues(read: Identifier): readonly (Expression | undefined)[] {
  const values = framedHeldValues(read, [], read);
  if (values === undefined) return [];
  const sources = values.initial === undefined ? values.held : [values.initial, ...values.held];
  return sources.map((value) => givenValue(value));
}

/** Match a helper's receiver formal to the lexical binding passed at that call site. */
function indexHelpers(call: CallExpression, index: Map<Node, CollectionHelper[]>): void {
  for (const helper of collectionHelpers(call)) {
    const variable = declaringOf(helper.actual)?.variable;
    const bound = variable === undefined ? undefined : boundName(variable, helper.actual);
    if (bound === undefined) continue;
    const found = index.get(bound);
    if (found === undefined) index.set(bound, [helper]);
    else found.push(helper);
  }
}

/** A collection chain retains its receiver and the inputs its mutator can store. */
function chainedCollectionInputs(call: CallExpression): readonly Expression[] {
  const write = mutatorCallInputs(call);
  return write?.returnsReceiver === true ? [...write.receivers, ...write.values] : [];
}

/**
 * Native collection constructor and mutator inputs that `heldByValue` leaves wrapped; of a branching
 * value, `flag ? new Map(…) : new Map(…)`, those of each arm.
 */
function collectionInputs(
  value: Expression,
  frames: CallFrame | undefined,
  traced: MutationTrace,
): readonly UntracedValue[] {
  const arms = branchArms(value);
  if (arms !== undefined) return framedValues(arms, frames);
  if (isNewExpression(value) && framedNativeConstructor(value.expression, COLLECTION_CONSTRUCTORS))
    return framedValues(argumentValues(value.arguments ?? []), frames);
  if (isCallExpression(value)) return framedValues(chainedCollectionInputs(value), frames);
  if (!isIdentifier(value)) return [];
  const variable = declaringOf(value)?.variable;
  if (variable === undefined) return [];
  const bound = boundName(variable, value);
  if (bound === undefined) return [];
  if (isParameterDeclaration(variable))
    return mutationInputs({ bound, scope: variable.parent, frames }, traced);
  const writes = mutationInputs({ bound, scope: variable.getSourceFile(), frames }, traced);
  return [...framedValues(collectionSources(variable, bound), frames), ...writes];
}

/** Outer-frame actuals for any followed formal read anywhere inside `node`. */
function formalInputs(node: Node, frames: CallFrame | undefined): readonly UntracedValue[] {
  if (frames === undefined) return [];
  const found: UntracedValue[] = [];
  for (const each of runtimeReads(node)) found.push(...framedFormalValues(each, frames));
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
  const pending = framedValues(handedValues(call), frames);
  const seenValues = new Set<string>();
  const seenFunctions = new Map<Node, Set<string>>();
  const seenImports = new Set<string>();
  const mutations = mutationTrace(mutationIndex, frames);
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
    pending.push(...collectionInputs(at, item.frames, mutations), ...formalInputs(at, item.frames));
    recordCallableSources(at, item.frames, awaited, {
      pending,
      imports,
      seenFunctions,
      seenImports,
    });
  }
  return { values, imports };
}
