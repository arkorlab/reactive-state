import {
  type BinaryExpression,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBlock,
  isElementAccessExpression,
  isExpressionStatement,
  isIdentifier,
  isIfStatement,
  isMethodDeclaration,
  isNewExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  type MethodDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { destructuredFirst } from './destructuring-order.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { framedAtMethod, framedReceiverDispatch } from './framed-at-methods.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { type InstalledMethod } from './framed-collection-prototypes.ts';
import { unreferencedLocalFunction } from './framed-function-references.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedLiteralObject } from './framed-literal-data.ts';
import { framedMapChainValues } from './framed-map-chain-values.ts';
import {
  installedGetters,
  unreadEntries,
  unseenAdmits,
  unseenChange,
} from './framed-map-changes.ts';
import { framedMapChain, framedMapChainSets, framedMapMutations } from './framed-map-mutations.ts';
import {
  freshMap,
  MAP_KINDS,
  type MapReading,
  mapKinds,
  nativeMap,
  typedMapError,
  type Formals,
} from './framed-map-readings.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedCondition, framedNativeConstructor } from './framed-sources.ts';
import { framedPossibleBranch, repeatedFrameRead } from './framed-writes.ts';
import { namesLocalMemberType } from './local-type-reading.ts';
import { constantValue } from './numbers.ts';
import { isTypeOnly, readsBinding } from './scope.ts';

const COPY_CONSTRUCTORS = new Set(['Map']);
const NATIVE_GETTERS = new Set(['Map.prototype.get', 'WeakMap.prototype.get']);

interface MapValueReading {
  readonly values: readonly Expression[] | undefined;
  readonly complete: boolean;
  readonly sameReceiver: boolean;
  /** Whether a possible write stores a value the compile cannot read. */
  readonly unread: boolean;
}

interface CopyWalk {
  readonly nativeCopies: boolean;
  /** An own get that may answer any entry reads every write, whatever its key. */
  readonly anyEntry: boolean;
  readonly identity: (node: Expression) => MapReading | undefined;
  overflow: boolean;
  /** Whether each copied source's selected entries were proved complete. */
  complete: boolean;
  /** Whether a write of a copied source stores a value the compile cannot read. */
  unread: boolean;
}

const COPY_LIMIT = 2048;

/**
 * An own get's possible result, whether it may answer any entry by acting on the Map, and whether
 * one's result is unread: a body the compile cannot read, or a method the source does not show.
 */
interface OwnReading {
  readonly result: boolean | undefined;
  readonly entries: boolean;
  readonly unread: boolean;
}

/** How an installed get answers; see `getterAnswer`. */
type GetterAnswer = 'closed' | 'entries' | 'error' | 'native' | 'unread';

/** What one read of a Map's get asks: the call, the Map it reads, and how a value is judged. */
interface MapRead {
  readonly call: CallExpression;
  readonly selection: MapSelection;
  readonly selected: MapReading;
  readonly names: ReadonlySet<string>;
  readonly error: (value: Expression, local: boolean) => boolean;
  readonly made: boolean;
  readonly nativeCopies: boolean;
  readonly identity: (node: Expression) => MapReading | undefined;
}

/** How a get's result is read: of a made Map, through native copies, past a caller's formals. */
interface MapOptions {
  readonly made: boolean;
  readonly nativeCopies?: boolean;
  readonly formals?: Formals;
}

/**
 * Native get results retain a selected entry or a directly written native Map value type; an own
 * get that acts on the Map may answer any entry, whatever the key. Where a replacement the reader
 * cannot read may answer or store instead (`unseenChange`), or a set chain may answer another
 * receiver than the Map (`elsewhereResult`), any entry may answer and no data proof stands, and the
 * get may answer an Error wherever the declared value type admits one. Where `nativeCopies`, the
 * entries of a Map copied in place are read from the Map it copies.
 */
export function framedMapResult(
  call: CallExpression,
  made: boolean | MapOptions,
  names: ReadonlySet<string>,
  error: (value: Expression, local: boolean) => boolean,
): boolean | undefined {
  const options: MapOptions = typeof made === 'boolean' ? { made } : made;
  const selection = mapGetSelection(call);
  if (selection === undefined) return undefined;
  const identity = (node: Expression): MapReading | undefined => nativeMap(node, options.formals);
  const selected = identity(selection.receiver);
  if (selected === undefined) return undefined;
  const read: MapRead = {
    call,
    selection,
    selected,
    names,
    error,
    made: options.made,
    nativeCopies: options.nativeCopies === true,
    identity,
  };
  return framedMapChain(selected, identity).certain ? certainResult(read) : elsewhereResult(read);
}

/** A get through a chain that surely answers the Map: its own get, what it holds, its declared type. */
function certainResult(read: MapRead): boolean | undefined {
  const { call, selection, selected } = read;
  const own = ownResult(
    call,
    selection.borrowed ? new Set<FrameBinding>() : selected.bindings,
    (value) => read.error(value, read.made),
    installedGetters(call, mapKinds(selected)),
  );
  if (own.result === true) return true;
  const change = unseenChange(call, selected, own.result === false);
  const unseen = own.unread || change !== undefined;
  const walk: CopyWalk = {
    nativeCopies: read.nativeCopies,
    anyEntry: own.entries || unseen,
    identity: read.identity,
    overflow: false,
    complete: true,
    unread: false,
  };
  const reading = mapValues(call, selected, walk.anyEntry ? undefined : selection.key, walk);
  if (walk.overflow) return true;
  // A definite own get answers itself where only what the Map holds may have changed.
  if (change !== 'getter' && own.result === false && reading?.sameReceiver === true) return false;
  if (unseen) return unseenResult(reading, read);
  if (reading === undefined) return undefined;
  return readingAnswer(reading, read);
}

/** An Error among the read values, a complete reading of known data, or what the declared type says. */
function readingAnswer(reading: MapValueReading, read: MapRead): boolean | undefined {
  const { values } = reading;
  if (values?.some((value) => read.error(value, read.made)) === true) return true;
  const proven = !read.made && reading.complete;
  if (proven && knownData(values, (value) => read.error(value, true))) return false;
  return declaredError(read.selected, reading.unread, read.names);
}

/**
 * What a get answers through a set chain that may answer another receiver than the Map
 * (`framedMapChain`): an Error any collection's installed get may answer, or the Map's own get
 * where the chain may answer the Map itself, which only a set answering a collection of its own
 * making rules out (`freshChain`); else what a replacement the reader cannot read leaves
 * (`unseenResult`): the declared value type, or anything.
 */
function elsewhereResult(read: MapRead): boolean | undefined {
  const { call, selection, selected } = read;
  const asked = (value: Expression) => read.error(value, read.made);
  const own = !selection.borrowed && !freshChain(selected, read.identity);
  const readings = [
    ownResult(call, new Set<FrameBinding>(), asked, installedGetters(call, MAP_KINDS)),
    ...(own ? [ownResult(call, selected.bindings, asked, [])] : []),
  ];
  if (readings.some((reading) => reading.result === true)) return true;
  const walk: CopyWalk = {
    nativeCopies: read.nativeCopies,
    anyEntry: true,
    identity: read.identity,
    overflow: false,
    complete: true,
    unread: false,
  };
  const reading = mapValues(call, selected, undefined, walk);
  return walk.overflow ? true : unseenResult(reading, read);
}

/**
 * Whether a set chain surely answers a native Map or WeakMap its set makes itself: each own set it
 * runs instead of the native one (`framedMapChainSets`) returns such a construction directly
 * (`framedAtMethod`), which holds none of the Map's own methods. One that may return anything else,
 * its receiver among it, does not.
 */
function freshChain(selected: MapReading, identity: CopyWalk['identity']): boolean {
  const sets = framedMapChainSets(selected, identity);
  return (
    sets.length > 0 &&
    sets.every((value) => framedAtMethod(value, (returned) => !freshMap(returned)) === false)
  );
}

/**
 * What a get a replacement the reader cannot read may answer instead (`unseenChange`)
 * answers: an Error a value it may still answer holds, and one wherever the declared value type
 * admits one (`unseenAdmits`), else what the declared type says (`declaredError`); never data.
 */
function unseenResult(reading: MapValueReading | undefined, read: MapRead): boolean | undefined {
  if (reading?.values?.some((value) => read.error(value, read.made)) === true) return true;
  return unseenAdmits(read.selected)
    ? true
    : declaredError(read.selected, reading?.unread === true, read.names);
}

/**
 * What a Map's declared value type says where no written value answers: a construction given an
 * input the compile cannot read (`unreadEntries`), or a write of a value it cannot read
 * (`unread`), may hold an Error where that type admits one (`unseenAdmits`), as any value where
 * none is declared; and a written native value type that names one does.
 */
function declaredError(
  selected: MapReading,
  unread: boolean,
  names: ReadonlySet<string>,
): boolean | undefined {
  if (unreadEntries(selected) || (unread && unseenAdmits(selected))) return true;
  const explicit = selected.construction?.typeArguments?.[1];
  if (explicit !== undefined && namesLocalMemberType(explicit, [], names)) return true;
  return typedMapError(selected.type, names) ? true : undefined;
}

/**
 * A source-known set chain retains possible stored values before native type fallbacks; a get that
 * may answer any entry (`anyEntry`) reads every write, whatever its key, on a WeakMap too.
 */
function mapValues(
  call: CallExpression,
  selected: MapReading,
  key: Expression | undefined,
  walk: CopyWalk,
): MapValueReading | undefined {
  const entries = selected.construction?.arguments?.[0];
  const written = entries === undefined ? undefined : selectedValues(entries, key, walk);
  const initial = written ?? copiedWrittenValues(call, entries, key, walk);
  return mapValuesWithInitial(call, selected, { ...walk, key, initial });
}

/** Apply source-known writes after a copied source's initial values have been collected. */
function mapValuesWithInitial(
  call: CallExpression,
  selected: MapReading,
  context: {
    readonly key: Expression | undefined;
    readonly initial: readonly Expression[] | undefined;
    readonly anyEntry: boolean;
    readonly complete: boolean;
    readonly unread: boolean;
    readonly identity: (node: Expression) => MapReading | undefined;
  },
): MapValueReading | undefined {
  const { initial, identity } = context;
  const mutation = framedMapMutations(call, selected, context);
  if (mutation === undefined && selected.sets.length > 0) {
    if (selected.construction !== undefined) return undefined;
    const chain = framedMapChain(selected, identity);
    return chain.possible
      ? {
          values: framedMapChainValues(call, selected.sets),
          complete: false,
          sameReceiver: chain.certain,
          unread: context.unread,
        }
      : undefined;
  }
  return {
    values: mutation?.values ?? initial,
    complete: context.complete && (mutation === undefined || mutation.complete),
    sameReceiver: mutation?.sameReceiver ?? true,
    unread: context.unread || mutation?.unread === true,
  };
}

/** A copied source Map contributes its earlier possible writes in the original read context. */
function copiedWrittenValues(
  call: CallExpression,
  input: Expression | undefined,
  key: Expression | undefined,
  walk: CopyWalk,
): readonly Expression[] | undefined {
  if (input === undefined || !walk.nativeCopies) return undefined;
  const chain = copiedChain(input, key, walk);
  if (chain === undefined) return undefined;
  let { initial } = chain;
  for (let inner = chain.maps.pop(); inner !== undefined; inner = chain.maps.pop()) {
    const reading = mapValuesWithInitial(call, inner, { ...walk, key, initial });
    initial = reading?.values;
    walk.complete &&= reading?.complete === true;
    walk.unread ||= reading?.unread === true;
  }
  return initial;
}

/** The Maps a copied source goes through, outermost first, and the entries the innermost is given. */
function copiedChain(
  input: Expression,
  key: Expression | undefined,
  walk: CopyWalk,
):
  | { readonly maps: MapReading[]; readonly initial: readonly Expression[] | undefined }
  | undefined {
  const maps: MapReading[] = [];
  const seen = new Set<Expression>();
  let source: Expression | undefined = input;
  let initial: readonly Expression[] | undefined;
  while (source !== undefined) {
    const current = unwrapped(source);
    if (seen.has(current) || seen.size >= COPY_LIMIT) {
      walk.overflow = true;
      return undefined;
    }
    seen.add(current);
    const inner = walk.identity(current);
    if (inner === undefined) break;
    maps.push(inner);
    const entries = inner.construction?.arguments?.[0];
    initial = entries === undefined ? undefined : selectedValues(entries, key, walk);
    if (initial !== undefined) break;
    source = entries;
  }
  return { maps, initial };
}

/** Only wholly known data or locally constructed Error words establish a data result. */
function knownData(
  values: readonly Expression[] | undefined,
  local: (value: Expression) => boolean,
): boolean {
  return (
    values !== undefined &&
    values.length > 0 &&
    values.every((value) => framedLiteralObject(value) || local(value))
  );
}

export interface MapSelection {
  readonly receiver: Expression;
  readonly key: Expression | undefined;
  readonly borrowed: boolean;
}

/** Explicit native borrowing bypasses instance own methods and retains its actual receiver and key. */
export function mapGetSelection(call: CallExpression): MapSelection | undefined {
  const member = unwrapped(call.expression);
  const reflected = globalPathOf(member)?.join('.') === 'Reflect.apply';
  const wrapper =
    (isPropertyAccessExpression(member) || isElementAccessExpression(member)) &&
    (frameMemberName(member) === 'call' || frameMemberName(member) === 'apply');
  const native =
    reflected || wrapper ? framedNativeArguments(call, NATIVE_GETTERS, true) : undefined;
  if (native !== undefined && !native.constructed) {
    const prefix = framedArgumentPrefix(call, call.arguments);
    const receiver = prefix.values[reflected ? 1 : 0];
    if (receiver === undefined) return undefined;
    const args = native.args;
    const key = args === undefined ? undefined : framedArgumentPrefix(call, args, 1).values[0];
    return { receiver, key, borrowed: true };
  }
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    frameMemberName(member) !== 'get'
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  const key = prefix.unknown || prefix.alternatives !== undefined ? undefined : prefix.values[0];
  return { receiver: member.expression, key, borrowed: false };
}

/**
 * Exact written entry keys select the last matching value; unknown keys retain all entry values.
 * The entries are read past a quiet comma and through unexposed whole `const` aliases
 * (`framedQuietSource`).
 */
function selectedValues(
  node: Expression,
  key: Expression | undefined,
  options: { readonly nativeCopies?: boolean },
): readonly Expression[] | undefined {
  const value = framedQuietSource(options.nativeCopies === true ? copiedMapInput(node) : node);
  if (value === undefined || !isArrayLiteralExpression(value)) return undefined;
  const wanted = key === undefined ? undefined : constantValue(unwrapped(key));
  const values: Expression[] = [];
  let exact = wanted !== undefined;
  let selected: Expression | undefined;
  for (const element of value.elements) {
    if (isOmittedExpression(element) || isSpreadElement(element)) return undefined;
    const entry = unwrapped(element);
    if (!isArrayLiteralExpression(entry) || entry.elements.some((each) => isSpreadElement(each)))
      return undefined;
    const [entryKey, entryValue] = entry.elements;
    if (
      entryKey === undefined ||
      entryValue === undefined ||
      isOmittedExpression(entryKey) ||
      isOmittedExpression(entryValue)
    )
      return undefined;
    values.push(entryValue);
    const known = constantValue(unwrapped(entryKey));
    if (known === undefined) exact = false;
    else if (known === wanted || Object.is(known, wanted)) selected = entryValue;
  }
  if (!exact) return values;
  return selected === undefined ? [] : [selected];
}

/** Inline native copies keep their original inner source without following mutable aliases. */
function copiedMapInput(node: Expression): Expression {
  let value = unwrapped(node);
  while (
    isNewExpression(value) &&
    framedNativeConstructor(value.expression, COPY_CONSTRUCTORS) &&
    value.arguments?.length === 1
  ) {
    const input = value.arguments[0];
    if (input === undefined) break;
    value = unwrapped(input);
  }
  return value;
}

/**
 * Possible own results supplement the native result unless a definite prefix replaces the method.
 * An own get that acts on the Map — through its own `this` or a name for it, put to any use but its
 * returned value — replaces nothing for certain, and its reads may answer any entry. One whose
 * result is unread, a body the compile cannot read or a method the source does not show, may
 * answer anything, any entry among it. The native get installed again reads the selected key.
 */
function ownResult(
  call: CallExpression,
  bindings: ReadonlySet<FrameBinding>,
  error: (value: Expression) => boolean,
  inherited: readonly InstalledMethod[],
): OwnReading {
  const owner = executionOwner(call);
  const assignments = ownGetters(call, bindings);
  let definite: BinaryExpression | undefined;
  for (const node of assignments)
    if (definiteBefore(node, call, owner) && (definite === undefined || node.pos > definite.pos))
      definite = node;
  // A definite own get answers itself, whatever the prototype holds.
  const installed = [
    ...assignments.filter((node) => !hiddenGetter(node, definite, owner)).map((node) => node.right),
    ...(definite === undefined ? inherited : []),
  ];
  const answers = new Set<GetterAnswer>();
  for (const value of installed) {
    const answer = value === undefined ? 'unread' : getterAnswer(value, bindings, error);
    if (answer === 'error') return { result: true, entries: false, unread: false };
    answers.add(answer);
  }
  const unread = answers.has('unread');
  const entries = unread || answers.has('entries');
  const closed = definite !== undefined && !answers.has('native') && !entries;
  return { result: closed ? false : undefined, entries, unread };
}

/**
 * How an installed get answers: as the native get, which reads the selected key; with a possible
 * error; unread, a body the compile cannot read or a method the source does not show; through the
 * Map it acts on (`entries`); or with its own closed result.
 */
function getterAnswer(
  value: Expression | MethodDeclaration,
  bindings: ReadonlySet<FrameBinding>,
  error: (value: Expression) => boolean,
): GetterAnswer {
  if (!isMethodDeclaration(value) && framedNativeConstructor(value, NATIVE_GETTERS))
    return 'native';
  const result = framedAtMethod(value, error);
  if (result === true) return 'error';
  if (result === undefined) return 'unread';
  return framedReceiverDispatch(value, (name) => namesMap(name, bindings)) ? 'entries' : 'closed';
}

/** A later definite same-owner get assignment supersedes only its earlier own assignments. */
function hiddenGetter(
  node: BinaryExpression,
  definite: BinaryExpression | undefined,
  owner: Node,
): boolean {
  return (
    definite !== undefined &&
    node !== definite &&
    node.end <= definite.end &&
    executionOwner(node) === owner
  );
}

/** A read of a whole binding of the selected Map, as an own method's closure may make. */
function namesMap(name: Identifier, bindings: ReadonlySet<FrameBinding>): boolean {
  const selected = frameBindingOf(name);
  return (
    selected?.keys.length === 0 &&
    name !== selected.binding.name &&
    bindings.has(selected.binding) &&
    readsBinding(name)
  );
}

/** All possible lexical get assignments retain their original execution and branch context. */
function ownGetters(
  call: CallExpression,
  bindings: ReadonlySet<FrameBinding>,
): readonly BinaryExpression[] {
  if (bindings.size === 0) return [];
  const owner = executionOwner(call);
  const found: BinaryExpression[] = [];
  const pending: Node[] = [call.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (
      isBinaryExpression(node) &&
      node.operatorToken.kind === SyntaxKind.EqualsToken &&
      getterTarget(node.left, bindings) &&
      possibleBefore(node, call, owner, bindings) &&
      framedPossibleBranch(node)
    )
      found.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/** A standalone prefix and source-proven selected if arms establish an executed replacement. */
function definiteBefore(node: BinaryExpression, read: Node, owner: Node): boolean {
  if (executionOwner(node) !== owner || node.end > read.pos || !isExpressionStatement(node.parent))
    return false;
  let within: Node = node.parent;
  for (;;) {
    const parent = within.parent;
    if (parent === owner) return true;
    if (isBlock(parent)) {
      within = parent;
      continue;
    }
    if (!isIfStatement(parent)) return false;
    const condition = framedCondition(parent.expression);
    if (condition === undefined) return false;
    const selected: Node | undefined = condition ? parent.thenStatement : parent.elseStatement;
    if (within !== selected) return false;
    within = parent;
  }
}

/** The same lexical receiver identity, excluding destructured fields and unrelated names. */
function getterTarget(node: Expression, bindings: ReadonlySet<FrameBinding>): boolean {
  const value = unwrapped(node);
  if (
    (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) ||
    frameMemberName(value) !== 'get'
  )
    return false;
  const receiver = unwrapped(value.expression);
  if (!isIdentifier(receiver)) return false;
  const selected = frameBindingOf(receiver);
  return selected?.keys.length === 0 && bindings.has(selected.binding);
}

/** Same-owner prefixes and repeated reads preserve the existing conservative execution boundary. */
function possibleBefore(
  node: Node,
  read: Node,
  owner: Node,
  bindings: ReadonlySet<FrameBinding>,
): boolean {
  const writer = executionOwner(node);
  if (writer !== owner) return !unreferencedLocalFunction(writer, owner);
  if (node.pos < read.pos || destructuredFirst(node, read)) return true;
  for (const binding of bindings)
    if (repeatedFrameRead(node, read, binding, owner) || executionOwner(binding) !== owner)
      return true;
  return false;
}
