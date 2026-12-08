import {
  type ArrayLiteralExpression,
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isBlock,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isOmittedExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  type SpreadElement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { answersLater } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { arrayCopyMayBeOverridden, arrayCopyViews } from './framed-array-copies.ts';
import { copyWithinArrayViews } from './framed-array-copywithin-views.ts';
import { entryArrayViews } from './framed-array-enumerations.ts';
import { argumentArrayExposed, argumentArrayReached } from './framed-array-exposure.ts';
import { arrayFactoryViews } from './framed-array-factories.ts';
import { constantArrayInitializer, selectedArrayIndex } from './framed-array-index.ts';
import { arrayMutatorMayBeOverridden, mutatorArrayViews } from './framed-array-mutator-views.ts';
import { arrayProjectedViews, arrayProjectionMayBeOverridden } from './framed-array-projections.ts';
import { priorReorderedView } from './framed-array-reorders.ts';
import {
  arrayRestView,
  insideView,
  keyedArrayView,
  type ArrayElementView,
} from './framed-array-rest.ts';
import { insertedErrors, spreadReadings } from './framed-array-source-readings.ts';
import { arrayMethodMayBeOverridden } from './framed-arrays.ts';
import { asyncArrayFactoryViews } from './framed-async-array-factories.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { framedCopiedUnread } from './framed-copied-inputs.ts';
import { asyncFoundElements } from './framed-find-results.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { mapperRestReadingViews } from './framed-mapper-rest.ts';
import {
  indexedReading,
  literalKeyedReading,
  nestedArrayReadings,
} from './framed-nested-selections.ts';
import { framedQuietOperand } from './framed-quiet-operands.ts';
import { framedCondition } from './framed-sources.ts';
import { framedAssignedSources } from './framed-writes.ts';

/** Native array element selections retain the error identity of their possible results. */

export {
  argumentArrayExposed,
  argumentArrayReached,
  type ExposureReach,
} from './framed-array-exposure.ts';

type ElementReading = ArrayElementView;

interface ElementProof {
  readonly error: (value: Expression, keys?: readonly string[]) => boolean;
  readonly typed: (value: Expression, index: number | undefined) => boolean;
  readonly mutatorResults?: boolean;
  readonly writerOrigins?: boolean;
  readonly projected?: (call: CallExpression, view: ArrayElementView) => void;
  readonly sources?: (reading: ArrayElementView) => readonly Expression[];
  readonly own?: (reading: ArrayElementView) => boolean | undefined;
  readonly spread?: (
    spread: SpreadElement,
    array: ArrayLiteralExpression,
    position: number | undefined,
    keys: readonly string[],
  ) => readonly ArrayElementView[] | undefined;
}

/** Source-written arrays and native array annotations supply a native at call's selected element. */
export function framedArrayAt(node: Expression, proof: ElementProof): boolean | undefined {
  if (!isCallExpression(node)) return undefined;
  const selected = nativeSelection(node);
  if (selected === undefined) return undefined;
  const { receiver } = selected;
  if (!selected.borrowed && proof.writerOrigins !== true && arrayMethodMayBeOverridden(node, 'at'))
    return true;
  const index = selected.unknown ? undefined : selectedArrayIndex(selected.argument);
  if (index !== undefined && !Number.isFinite(index)) return false;
  return selectedError(receiver, index, proof, node);
}

interface AtSelection {
  readonly receiver: Expression;
  readonly argument: Expression | undefined;
  readonly unknown: boolean;
  readonly borrowed: boolean;
}

/** Borrowed native calls retain their receiver even when an apply list is unknown. */
function nativeSelection(call: CallExpression): AtSelection | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.join('.') === 'Array.prototype.at') {
    const argument =
      borrowed.applied === undefined
        ? atArgument(call, borrowed.given)
        : appliedArgument(borrowed.applied);
    return { receiver: borrowed.receiver, borrowed: true, ...argument };
  }
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  if (frameMemberName(method) !== 'at') return undefined;
  return {
    receiver: unwrapped(method.expression),
    ...atArgument(call, call.arguments),
    borrowed: false,
  };
}

/** Closed argument tuples retain one consumed slot; unknown or exposed tuples retain every index. */
function atArgument(
  call: CallExpression,
  given: readonly Expression[],
): Pick<AtSelection, 'argument' | 'unknown'> {
  const prefix = framedArgumentPrefix(call, given, 1);
  const argument = prefix.values[0];
  return {
    argument: argument !== undefined && isOmittedExpression(argument) ? undefined : argument,
    unknown: prefix.unknown || prefix.alternatives !== undefined,
  };
}

/** A written apply array contributes its first argument; other argument lists keep all indices possible. */
function appliedArgument(expression: Expression): Pick<AtSelection, 'argument' | 'unknown'> {
  let value = unwrapped(expression);
  const seen = new Set<Node>();
  const aliases = new Set<FrameBinding>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const selected = frameBindingOf(value);
    const initializer = constantArrayInitializer(value);
    if (selected === undefined || initializer === undefined) break;
    aliases.add(selected.binding);
    value = unwrapped(initializer);
  }
  if (argumentArrayReached(expression, aliases)) return { argument: undefined, unknown: true };
  if (value.kind === SyntaxKind.NullKeyword || globalPathOf(value)?.join('.') === 'undefined')
    return { argument: undefined, unknown: false };
  if (!isArrayLiteralExpression(value)) return { argument: undefined, unknown: true };
  const argument = value.elements[0];
  if (argument === undefined || isOmittedExpression(argument))
    return { argument: undefined, unknown: false };
  return { argument, unknown: isSpreadElement(argument) };
}

/**
 * Literal positions remain exact; unknown positions retain every possible written element. Each
 * source is read past quiet commas (`framedQuietOperand`). A reading that is the same as one the
 * walk has read (`sameReading`) is not read again, as a layer that spreads or concatenates the
 * layer before it twice reaches that layer by two routes, and the routes of a chain of such layers
 * double with each one: the walk reads each reading once, and it answers what reading it again would.
 */
export function selectedError(
  receiver: Expression,
  index: number | undefined,
  proof: ElementProof,
  read?: Node,
): boolean {
  const pending: {
    readonly reading: ElementReading;
    readonly ancestors: ReadonlySet<Node>;
  }[] = [{ reading: { value: receiver, index }, ancestors: new Set<Node>() }];
  const readings = new Map<Node, ElementReading[]>();
  for (let branch = pending.pop(); branch !== undefined; branch = pending.pop()) {
    const { reading } = branch;
    const value = framedQuietOperand(reading.value);
    if (branch.ancestors.has(value)) continue;
    const same = readings.get(value);
    if (same?.some((each) => sameReading(each, reading)) === true) continue;
    if (same === undefined) readings.set(value, [reading]);
    else same.push(reading);
    const sources: ElementReading[] = [];
    if (readingError({ ...reading, value }, { proof, pending: sources, read })) return true;
    const ancestors = new Set([...branch.ancestors, value]);
    pending.push(...sources.map((source) => ({ reading: source, ancestors })));
  }
  return false;
}

/** Whether two readings of the same value ask for the same slots, keys and copies. */
function sameReading(first: ElementReading, second: ElementReading): boolean {
  return (
    first.index === second.index &&
    first.start === second.start &&
    first.end === second.end &&
    first.capture === second.capture &&
    first.element === second.element &&
    first.typeOnly === second.typeOnly &&
    first.unread === second.unread &&
    sameCopied(first.copied, second.copied) &&
    sameRest(first.packedRest, second.packedRest) &&
    (first.keys?.length ?? 0) === (second.keys?.length ?? 0) &&
    (first.keys ?? []).every((key, at) => key === second.keys?.[at])
  );
}

/** Whether two views copy their elements from an input under the same declared type. */
function sameCopied(first: ElementReading['copied'], second: ElementReading['copied']): boolean {
  if (first === undefined || second === undefined) return first === second;
  return (
    first.declared === second.declared &&
    first.follow === second.follow &&
    first.depth === second.depth &&
    first.own === second.own &&
    first.array === second.array
  );
}

/** Whether two native mapper rest arrays wrap the same remaining arguments. */
function sameRest(
  first: ElementReading['packedRest'],
  second: ElementReading['packedRest'],
): boolean {
  if (first === undefined || second === undefined) return first === second;
  return (
    first.receiver === second.receiver &&
    first.index === second.index &&
    first.offset === second.offset
  );
}

/** Whole ordinary assignment sources retain their selected position; logical RHS stays opaque. */
function assignedArrays(value: Expression, index: number | undefined): readonly ElementReading[] {
  if (!isIdentifier(value)) return [];
  const readings: ElementReading[] = [];
  for (const source of framedAssignedSources(value)) {
    const parent = source.value.parent;
    if (
      source.keys.length > 0 ||
      (isBinaryExpression(parent) &&
        parent.right === source.value &&
        parent.operatorToken.kind !== SyntaxKind.EqualsToken)
    )
      continue;
    readings.push({ value: source.value, index });
  }
  return readings;
}

/** A whole lexical array alias retains its initializer without inventing member types. */
function arrayInitializer(value: Expression): Expression | undefined {
  if (!isIdentifier(value)) return undefined;
  const selected = frameBindingOf(value);
  return selected === undefined || selected.keys.length > 0
    ? undefined
    : selected.binding.initializer;
}

/** Known positions ignore unrelated literal elements; spread positions remain conservatively possible. */
function literalError(
  array: ArrayLiteralExpression,
  reading: ElementReading,
  proof: ElementProof,
  pending: ElementReading[],
): boolean {
  const { index } = reading;
  const exact = !array.elements.some((each) => isSpreadElement(each));
  const position = index !== undefined && index < 0 ? array.elements.length + index : index;
  const start = reading.start ?? 0;
  const end = reading.end ?? array.elements.length;
  let elements: readonly (Expression | undefined)[] = array.elements;
  if (position !== undefined && exact) {
    elements = position >= start && position < end ? [array.elements[position]] : [];
  } else if (exact) elements = array.elements.slice(start, end);
  for (const element of elements) {
    if (element === undefined || isOmittedExpression(element)) continue;
    if (isSpreadElement(element)) pending.push(...spreadReadings(element, array, reading, proof));
    else if (keyedError(element, reading.keys, proof, pending)) return true;
  }
  return false;
}

/** Native predicate selectors retain any possible selected element, excluding indexes and booleans. */
export function framedArrayFind(call: CallExpression, proof: ElementProof): boolean | undefined {
  const selected = findSelection(call);
  if (selected === undefined) return undefined;
  if (
    !selected.borrowed &&
    proof.writerOrigins !== true &&
    arrayMethodMayBeOverridden(call, selected.method)
  )
    return true;
  if (!selected.unknown) {
    const found = asyncFoundElements(call, selected.receiver, selected.method, stableSource);
    if (found !== undefined) return found.some((each) => proof.error(each));
    if (falsePredicate(selected.argument)) return false;
  }
  return selectedError(selected.receiver, undefined, proof, call);
}

interface FindSelection extends AtSelection {
  readonly method: string;
}

/** Direct and borrowed find/findLast share the same explicit receiver and first predicate slot. */
function findSelection(call: CallExpression): FindSelection | undefined {
  const borrowed = borrowedTextCall(call);
  const path = borrowed?.path.join('.');
  if (
    borrowed !== undefined &&
    (path === 'Array.prototype.find' || path === 'Array.prototype.findLast')
  ) {
    const args =
      borrowed.applied === undefined
        ? { argument: borrowed.given[0], unknown: isSpreadElement(borrowed.given[0] ?? call) }
        : appliedArgument(borrowed.applied);
    return {
      receiver: borrowed.receiver,
      method: borrowed.path.at(-1) ?? '',
      borrowed: true,
      ...args,
    };
  }
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const method = frameMemberName(member);
  if (method !== 'find' && method !== 'findLast') return undefined;
  const argument = call.arguments[0];
  return {
    receiver: unwrapped(member.expression),
    method,
    argument,
    unknown: argument !== undefined && isSpreadElement(argument),
    borrowed: false,
  };
}

/**
 * A written false body selects nothing; an async predicate's Promise is truthy, so it selects the
 * first element it visits, and without an exact answer every element stays possible.
 */
function falsePredicate(node: Expression | undefined): boolean {
  if (node === undefined) return false;
  const value = unwrapped(node);
  if (!(isArrowFunction(value) && !isBlock(value.body) && framedCondition(value.body) === false))
    return false;
  return !answersLater(value);
}

/** Concat's quiet slots, whose proof an exposure drops, count only a loop body's repeated uses. */
const provenSource = (receiver: Expression): boolean => stableSource(receiver, receiver, false);

/**
 * Only an unexposed whole array source retains an exact copy position. A use that may run before the
 * copy counts: in what a destructuring pattern around it destructures, and in a loop's condition or
 * update, unless `reached` is false.
 */
function stableSource(expression: Expression, at: Expression = expression, reached = true) {
  let value = unwrapped(expression);
  const aliases = new Set<FrameBinding>();
  while (isIdentifier(value)) {
    const selected = frameBindingOf(value);
    if (selected === undefined || selected.keys.length > 0 || aliases.has(selected.binding))
      return false;
    aliases.add(selected.binding);
    if (selected.binding.initializer === undefined) return false;
    value = unwrapped(selected.binding.initializer);
  }
  return !argumentArrayExposed(at, aliases, undefined, reached);
}

/** Copied slots retain their creation-time receiver and selected offset. */
function expandCopiedArray(
  reading: ElementReading,
  pending: ElementReading[],
  proof: ElementProof,
): boolean {
  const mutatorResults = proof.mutatorResults === true;
  const writerOrigins = proof.writerOrigins === true;
  const projected = writerOrigins ? proof.projected : undefined;
  const rest = arrayRestView(reading.value, reading.index);
  if (rest !== undefined) {
    pending.push({
      ...rest,
      start: (rest.start ?? 0) + (reading.start ?? 0),
      keys: [...(rest.keys ?? []), ...(reading.keys ?? [])],
    });
    return true;
  }
  const entries = entryArrayViews(reading.value, reading.index, stableSource);
  if (entries !== undefined) {
    pending.push(
      ...entries.map((entry) => {
        return {
          ...entry,
          keys: [...(entry.keys ?? []), ...(reading.keys ?? [])],
        };
      }),
    );
    return true;
  }
  const settled = asyncArrayFactoryViews(reading.value, reading.index, stableSource);
  if (settled !== undefined) {
    pending.push(...settled.map((view) => keyedArrayView(view, reading)));
    return true;
  }
  if (!isCallExpression(reading.value)) return false;
  const within = writerOrigins ? copyWithinArrayViews(reading.value, reading) : undefined;
  if (within !== undefined) {
    pending.push(...within);
    return true;
  }
  const mutated = mutatorResults ? mutatorArrayViews(reading) : undefined;
  if (mutated !== undefined) {
    pending.push(...mutated);
    return true;
  }
  const factory = arrayFactoryViews(reading.value, reading.index, stableSource);
  const mapped =
    factory === undefined
      ? arrayProjectedViews(reading.value, reading.index, stableSource)
      : undefined;
  const copies =
    factory ?? mapped ?? arrayCopyViews(reading.value, reading.index, provenSource, stableSource);
  if (copies === undefined) return false;
  notifyProjected(reading.value, reading, mapped, projected);
  pending.push(
    ...copies.map((copy) => {
      return {
        ...copy,
        keys: [...(copy.keys ?? []), ...(reading.keys ?? [])],
      };
    }),
  );
  return true;
}

/** A writer can retain the original mapper for each selected projection. */
function notifyProjected(
  call: CallExpression,
  reading: ElementReading,
  views: readonly ArrayElementView[] | undefined,
  notify: ElementProof['projected'],
): void {
  if (views === undefined || notify === undefined) return;
  for (const view of views) notify(call, keyedArrayView(view, reading));
}

/** A selected value read on by its keys; a written array read by an index key is followed in. */
function keyedError(
  value: Expression,
  keys: readonly string[] | undefined,
  proof: ElementProof,
  pending: ElementReading[],
): boolean {
  const keyed = literalKeyedReading(value, keys) ?? indexedReading(value, keys);
  if (keyed !== undefined) pending.push(keyed);
  return proof.error(value, keys);
}

/** What the value's written annotation, read by the selected position and keys, says. */
function typedError(value: Expression, reading: ElementReading, proof: ElementProof): boolean {
  return (reading.keys?.length ?? 0) > 0
    ? proof.error(value, [String(reading.index ?? 0), ...(reading.keys ?? [])])
    : proof.typed(value, reading.index);
}

/**
 * One source reading retains its own bounds, copy time and original lexical nodes; an input the
 * compile cannot read whose declared element type admits an Error (`unread`) may hold one.
 */
function readingError(reading: ElementReading, context: ReadingContext): boolean {
  if (reading.unread === true) return true;
  const packed = mapperRestReadingViews(reading);
  if (packed !== undefined) {
    context.pending.push(...packed);
    return false;
  }
  if (reading.element !== true) return arrayReadingError(reading, context);
  const { value } = reading;
  const { proof, pending } = context;
  const keyed = literalKeyedReading(value, reading.keys);
  if (keyed !== undefined) return literalError(keyed.value, keyed, proof, pending);
  if (proof.error(value, reading.keys)) return true;
  // A named inner array read on by an index key keeps its own elements and writes.
  const indexed = indexedReading(value, reading.keys);
  return indexed !== undefined && arrayReadingError(indexed, context);
}

interface ReadingContext {
  readonly proof: ElementProof;
  readonly pending: ElementReading[];
  readonly read: Node | undefined;
}

/** Whether a call is a copy, a mapper or a mutator of an array that the file may give a method of its own. */
function mayBeOverriddenCall(value: Expression): boolean {
  return (
    isCallExpression(value) &&
    (arrayCopyMayBeOverridden(value) ||
      arrayProjectionMayBeOverridden(value) ||
      arrayMutatorMayBeOverridden(value))
  );
}

/** An array source read at a position, through its views, written annotation, writes and initializer. */
function arrayReadingError(reading: ElementReading, context: ReadingContext): boolean {
  const { value } = reading;
  const { proof, pending, read } = context;
  if (reading.typeOnly === true) return typedError(value, reading, proof);
  if (reading.copied?.follow === false) return framedCopiedUnread(reading);
  if (isArrayLiteralExpression(value)) {
    return literalError(value, reading, proof, pending);
  }
  if (!insideView(reading)) return false;
  const own = proof.own?.(reading);
  if (own !== undefined) return own;
  pending.push(
    ...(proof.sources?.(reading) ?? []).map((source) => ({ ...reading, value: source })),
  );
  // A copy, a mapper or a mutator the file may give an array of its own answers what no view of the
  // slots says: a reader of Error identity refuses, and a reader of origins goes on reading the
  // native views, which hold at least what a native one would.
  if (proof.writerOrigins !== true && mayBeOverriddenCall(value)) return true;
  if (expandCopiedArray({ ...reading, value }, pending, proof)) return false;
  if (framedCopiedUnread({ ...reading, value })) return true;
  pending.push(...nestedArrayReadings({ ...reading, value }));
  if (typedError(value, reading, proof)) return true;
  if (insertedErrors({ ...reading, value }, read, proof, pending)) return true;
  const selected = priorReorderedView(reading, read, proof.mutatorResults === true);
  pending.push(
    ...assignedArrays(value, selected.index).map((source) => ({ ...selected, ...source })),
  );
  const initializer = arrayInitializer(value);
  if (initializer !== undefined) pending.push({ ...selected, value: initializer });
  return false;
}
