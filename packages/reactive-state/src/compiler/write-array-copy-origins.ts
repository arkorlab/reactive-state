import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { functionSources } from './cross-functions.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { arrayCopyViews } from './framed-array-copies.ts';
import { copyWithinArrayViews } from './framed-array-copywithin-views.ts';
import { enumeratedArrayViews } from './framed-array-enumerations.ts';
import { arrayFactoryViews } from './framed-array-factories.ts';
import { arrayFromMapper } from './framed-array-from-mapper.ts';
import { framedArrayFromHeld } from './framed-array-from-results.ts';
import { arrayProjectedViews } from './framed-array-projections.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { argumentArrayExposed, selectedError } from './framed-array-selections.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietData, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { receiverSources } from './receiver-sources.ts';
import { heldByAsyncArrayFrom } from './write-array-from-async-origins.ts';
import { mapperThisOrigins } from './write-array-mapper-this-origins.ts';
import {
  containedContext,
  elementContext,
  followedWithin,
  framedActuals,
  heldByCall,
  ofModule,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { heldByPromiseResolution } from './write-promise-fulfillments.ts';
import { returnedArguments } from './write-return-arguments.ts';

/** Native copied elements retain their original nodes beside unchanged source-call origins. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const ARRAYS = new Set(['Array']);
const ARRAY_FROM = new Set(['Array.from']);
const ARRAY_IS_ARRAY = new Set(['Array.isArray']);
const OBJECT_ENTRIES = new Set(['Object.entries']);
const ENUMERATIONS = new Set(['Object.entries', 'Object.values']);
const PROJECTION_LIMIT = 2048;
const ACTIVE_PROJECTIONS = new WeakSet<CallExpression>();

interface Selection {
  readonly value: Expression;
  readonly keys: readonly string[];
  readonly projected?: boolean;
  readonly requiresAwait?: boolean;
  readonly mapper?: CallExpression;
}

/** Only a finite nonnegative caller selector consumes the copied array's element boundary. */
function numericSelector(path: readonly string[]): number | undefined {
  const first = path[0];
  return first !== undefined && /^(?:0|[1-9]\d*)$/u.test(first) ? Number(first) : undefined;
}

/** Literal source arrays keep their own iterator when no prior alias exposes them. */
function unchangedFactorySource(call: CallExpression): boolean {
  if (!framedNativeConstructor(call.expression, ARRAY_FROM)) return true;
  const source = framedArgumentPrefix(call).values[0];
  if (source === undefined) return false;
  let value = unwrapped(source);
  const aliases = new Set<FrameBinding>();
  while (isIdentifier(value)) {
    const selected = frameBindingOf(value);
    if (selected === undefined || selected.keys.length > 0 || aliases.has(selected.binding))
      return false;
    const binding = selected.binding;
    if (
      !isVariableDeclaration(binding) ||
      !isVariableDeclarationList(binding.parent) ||
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
      binding.initializer === undefined
    )
      return false;
    aliases.add(binding);
    value = unwrapped(binding.initializer);
  }
  return isArrayLiteralExpression(value) && !argumentArrayExposed(source, aliases, arrayLengthRead);
}

/** Reading an array's non-configurable length does not expose its iterator. */
function arrayLengthRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (
    !isPropertyAccessExpression(parent) ||
    parent.expression !== at ||
    parent.name.text !== 'length'
  )
    return false;
  const context = useOf(parent).parent;
  return (
    (isCallExpression(context) && context.arguments.some((argument) => argument === parent)) ||
    (isVariableDeclaration(context) && context.initializer === parent)
  );
}

/** A native isArray call with quiet arguments cannot replace the constructor's factory methods. */
function quietArrayRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (!isPropertyAccessExpression(parent) || parent.expression !== at) return false;
  if (!framedNativeConstructor(parent, ARRAY_IS_ARRAY)) return false;
  const call = parent.parent;
  return (
    isCallExpression(call) && call.expression === parent && call.arguments.every(framedQuietData)
  );
}

/** Native factory proof stays within unmodified Array methods and literal input arrays. */
function factoryEnvironment(call: CallExpression): boolean {
  return (
    unchangedNativeBind(call.expression, call, ARRAYS, quietArrayRead) &&
    unchangedFactorySource(call)
  );
}

function nativeFactory(call: CallExpression): boolean {
  return arrayFactoryViews(call, undefined, () => false) !== undefined && factoryEnvironment(call);
}

/** An immediate indexed factory result keeps its syntax selection even when the path is opaque. */
function factoryPosition(call: CallExpression): { index: number | undefined; unknown: boolean } {
  const { at, parent } = useOf(call);
  if (!isElementAccessExpression(parent) || parent.expression !== at)
    return { index: undefined, unknown: false };
  const key = frameMemberName(parent);
  return {
    index: key === undefined ? undefined : numericSelector([key]),
    unknown: key === undefined,
  };
}

/** Both ordinary native factory results and bounded mapper results keep their original holders. */
function factoryResult(call: CallExpression): boolean {
  return nativeFactory(call) || (factoryEnvironment(call) && framedArrayFromHeld(call, undefined));
}

/**
 * A selected native Array.from result can retain the source generator's yielded values: the one a
 * numeric selector names, or, where the selector is unknown (`copy[index]`, a loop's index) and the
 * read is of the elements, each of them.
 */
function consumedArrayFrom(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (call.arguments.length !== 1 || !framedNativeConstructor(call.expression, ARRAY_FROM))
    return [];
  const source = call.arguments[0];
  if (source === undefined || (numericSelector(path) === undefined && scene.elements !== true))
    return [];
  return held(source, path.slice(1), elementContext(scene, true));
}

/** The native Array methods that answer an array of the receiver's own elements, or of what a callback makes of each. */
const COPYING_METHODS: ReadonlySet<string> = new Set([
  'concat',
  'filter',
  'flat',
  'flatMap',
  'map',
  'slice',
  'toReversed',
  'toSorted',
  'toSpliced',
  'with',
]);
/** The native Array methods that answer one of the receiver's own elements. */
const SELECTING_METHODS: ReadonlySet<string> = new Set(['at', 'find', 'findLast']);

/**
 * A native copy's element, or the element a native selector answers, is the receiver's own: a write
 * through it writes what the receiver holds. The compile cannot tell, of a receiver it reads no
 * array of (an import), that a method named `slice` is Array's, so the call was read as a call of a
 * member of an instance, which answers nothing its module holds of its own; the receiver is read
 * for its elements, whichever one the index names, as an unknown index does for `Array.from`. The
 * copy's own members (`length`, a key that names no element) and the copy itself hold nothing of
 * it. A mapper's answer may be the element or a member of it, which the compile reads no further
 * than the receiver: a write through a clone the mapper makes is taken for a write of the list.
 * A layer that copies the one before more than once reads it once for each, in a scene of its own,
 * so the reads of a chain of them count as follows of the call (`followedWithin`): past the bound
 * the copy holds what the code does not show.
 */
export function consumedArrayCopy(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const source = copiedSource(call);
  if (source === undefined) return [];
  const { value, selects } = source;
  const index = numericSelector(path);
  if (!selects && index === undefined && scene.elements !== true) return [];
  const keys = index === undefined || selects ? path : path.slice(1);
  return followedWithin(call, () => {
    return held(value, keys, elementContext(scene, true)).map((each): HeldImport => {
      const origin: HeldImport = { ...each, fromCall: true };
      return origin;
    });
  });
}

/** The receiver of a native copying or selecting method, or the list `Array.from` is given a mapper for. */
function copiedSource(
  call: CallExpression,
): { readonly value: Expression; readonly selects: boolean } | undefined {
  if (framedNativeConstructor(call.expression, ARRAY_FROM)) {
    const list = call.arguments[0];
    if (list === undefined || isSpreadElement(list) || call.arguments.length < 2) return undefined;
    return { value: list, selects: false };
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const method = frameMemberName(callee);
  if (method === undefined) return undefined;
  if (COPYING_METHODS.has(method)) return { value: callee.expression, selects: false };
  return SELECTING_METHODS.has(method) ? { value: callee.expression, selects: true } : undefined;
}

/** Selected native projections retain written values without aliasing the fresh array shell. */
function projectedOrigins(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (ACTIVE_PROJECTIONS.has(call)) return [];
  ACTIVE_PROJECTIONS.add(call);
  try {
    return selectedProjection(call, path, scene, held);
  } finally {
    ACTIVE_PROJECTIONS.delete(call);
  }
}

/** An entry key is fresh; its value and mapped values can retain source holders. */
function selectedProjection(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const index = numericSelector(path);
  if (index === undefined && scene.elements !== true) return [];
  const entries = framedNativeConstructor(call.expression, OBJECT_ENTRIES);
  if (entries && path[1] !== '1' && !(path[1] === undefined && scene.elements === true)) return [];
  const factory = arrayFromMapper(call) !== undefined && factoryEnvironment(call);
  const origins = factory ? { heldValues: framedHeldValues } : undefined;
  const views = entries
    ? enumeratedArrayViews(call, index, true)
    : arrayProjectedViews(call, index, () => false, origins);
  if (views === undefined) return objectMembers(call, scene, held);
  const tail = path.slice(entries ? 2 : 1);
  const mapper = mapperInputs(call);
  const overflow =
    mapper !== undefined &&
    views.length * mapper.values.length * mapper.functions.length > PROJECTION_LIMIT;
  const conservative = overflow
    ? mapper.values.flatMap((value) => held(value, [], returnedContext(scene)))
    : [];
  return [
    ...conservative,
    ...views.flatMap((view) => {
      if (
        view.typeOnly === true ||
        view.packedRest !== undefined ||
        view.start !== undefined ||
        view.end !== undefined
      )
        return [];
      const keys = projectionKeys(view, tail);
      return [
        ...held(view.value, keys, returnedContext(scene)),
        ...mapperThisOrigins(call, view.value, {
          path: keys,
          factory,
          functions: mapper?.functions ?? [],
          scene,
          containerScene: shiftedContext(scene, entries ? 2 : 1),
          held,
        }),
        ...(overflow || mapper === undefined
          ? []
          : mapperOrigin(mapper, { call, answer: view.value, path: keys, scene, held })),
      ];
    }),
  ];
}

/**
 * What an enumeration of an object the compile reads no literal of (`Object.values`,
 * `Object.entries`: an imported object, a spread of one) holds: its members, as a spread of the
 * object holds them. The result of the call is a fresh array of them, so the object is read whole,
 * once its members are the elements. What the code selects of an element is read of the member, not
 * of the object: the object is not read as a list, nor at the selectors that follow the element
 * (`[i].nested`, `[i][1]`), and an await of the member falls where the member is (an entry's value
 * is one place further on than the element itself). Each read counts as a follow of the call
 * (`followedWithin`), as records that each enumerate the one before, twice, double the reads with
 * every layer.
 */
function objectMembers(call: CallExpression, scene: Scene, held: Hold): readonly HeldImport[] {
  if (!framedNativeConstructor(call.expression, ENUMERATIONS)) return [];
  const entry = framedNativeConstructor(call.expression, OBJECT_ENTRIES) ? 1 : 0;
  const members = shiftedContext(elementContext(containedContext(scene), false), entry);
  const context = returnedContext(members);
  return followedWithin(call, () => {
    return nativeArgumentAt(call, call.arguments, 0).flatMap((source) =>
      held(source, [], context).map((each): HeldImport => ({ ...each, fromCall: true })),
    );
  });
}

/** The original value and its selected source keys retain their member path. */
function projectionKeys(view: ArrayElementView, tail: readonly string[]): readonly string[] {
  if (view.element === true) return [...(view.keys ?? []), ...tail];
  return view.index === undefined || view.index < 0
    ? []
    : [String(view.index), ...(view.keys ?? []), ...tail];
}

/** The mapper's source-known callback and possible original input elements. */
export function mapperInputs(
  call: CallExpression,
): ReturnType<typeof mapperInputValues> | undefined {
  const factory = arrayFromMapper(call);
  if (factory !== undefined && factoryEnvironment(call))
    return mapperInputValues(factory.receiver, factory.callback);
  const borrowed = borrowedMapperInputs(call);
  if (borrowed !== undefined) return borrowed;
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return;
  const method = frameMemberName(member);
  if (method !== 'map' && method !== 'flatMap') return;
  const callback = call.arguments[0];
  if (callback === undefined) return;
  return mapperInputValues(member.expression, callback);
}

function borrowedMapperInputs(call: CallExpression) {
  const borrowed = borrowedTextCall(call);
  if (
    borrowed?.path.slice(0, -1).join('.') !== 'Array.prototype' ||
    (borrowed.path.at(-1) !== 'map' && borrowed.path.at(-1) !== 'flatMap')
  )
    return;
  const given =
    borrowed.applied === undefined
      ? borrowed.given
      : framedAppliedArguments(call, borrowed.applied);
  const prefix = given === undefined ? undefined : framedArgumentPrefix(call, given, 1);
  const callback = prefix?.unknown === false ? prefix.values[0] : undefined;
  if (callback === undefined) return;
  return mapperInputValues(borrowed.receiver, callback);
}

function mapperInputValues(receiver: Expression, callback: Expression) {
  return {
    values: receiverSources(receiver, [undefined]).filter(isExpression),
    functions: functionSources(callback).functions,
  };
}

/** A mapper formal retains each source-written element through the original callback. */
function mapperOrigin(
  mapper: NonNullable<ReturnType<typeof mapperInputs>>,
  context: {
    readonly call: CallExpression;
    readonly answer: Expression;
    readonly path: readonly string[];
    readonly scene: Scene;
    readonly held: Hold;
  },
): readonly HeldImport[] {
  const { call, answer, path, scene, held } = context;
  return mapper.functions.flatMap((fn) => {
    return mapper.values.flatMap((value) => {
      return returnedArguments(
        fn,
        answer,
        { call, borrowed: false, given: [value] },
        { path },
      ).flatMap(({ value: actual, path: prefix, consumed = 0 }) =>
        held(actual, [...prefix, ...path.slice(consumed)], returnedContext(scene)),
      );
    });
  });
}

/** Native copy recognition adds no fresh-shell or native-property-history exemption. */
export function heldByArrayCopy(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const within = copyWithinArrayViews(call, { value: call, index: undefined });
  const copied = within !== undefined || arrayCopyViews(call, undefined, () => false) !== undefined;
  const consumed = [
    ...consumedArrayFrom(call, path, scene, held),
    ...consumedArrayCopy(call, path, scene, held),
    ...heldByAsyncArrayFrom(call, path, scene, held),
  ];
  const extraProjected = projectedOrigins(call, path, scene, held);
  if (!copied && !factoryResult(call))
    return [...heldByPromiseResolution(call, path, scene, held), ...consumed, ...extraProjected];
  return followedWithin(call, () => {
    return copiedArrayOrigins({
      call,
      path,
      scene,
      held,
      within: within !== undefined,
      copied,
      consumed,
      extraProjected,
    });
  });
}

interface CopiedArrayQuery {
  readonly call: CallExpression;
  readonly path: readonly string[];
  readonly scene: Scene;
  readonly held: Hold;
  readonly within: boolean;
  readonly copied: boolean;
  readonly consumed: readonly HeldImport[];
  readonly extraProjected: readonly HeldImport[];
}

/** A selected copied element retains the query's original capture and member context. */
function copiedArrayOrigins(query: CopiedArrayQuery): readonly HeldImport[] {
  const { call, path, scene, held, within, copied, consumed, extraProjected } = query;
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  if (stopped) return [...prior, ...extraProjected];
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const position = copied ? { index: undefined, unknown: false } : factoryPosition(call);
  const index = numericSelector(by) ?? position.index;
  if (within && index === undefined && scene.elements !== true) return prior;
  const unknownSelection = position.unknown;
  if (!copied && index === undefined && !unknownSelection && numericSelector(path) === undefined)
    return [...prior, ...extraProjected];
  const depth = index === undefined && !unknownSelection ? 0 : 1;
  const rest = by.slice(depth);
  const selections: Selection[] = [];
  framedArrayFromHeld(
    call,
    index,
    (value, keys, requiresAwait) => {
      selections.push({ value, keys, projected: true, requiresAwait });
    },
    rest,
  );
  selectedError(
    call,
    index,
    {
      writerOrigins: true,
      // A formal receiver reads on from what the call a frame stands for hands it.
      sources: (view) => framedActuals(view.value, scene),
      error: (value, keys = []) => {
        selections.push({ value, keys });
        return false;
      },
      typed: () => false,
      projected: (mapper, view) => {
        if (
          copied &&
          quietCopyReceiver(call) &&
          view.element === true &&
          view.packedRest === undefined &&
          view.start === undefined &&
          view.end === undefined
        )
          selections.push({ value: view.value, keys: view.keys ?? [], mapper });
      },
    },
    call,
  );
  const offsets = copiedOffsets(within, by, path, depth);
  const retained = selections.flatMap((selection) =>
    ofModule(heldCopiedSelection(selection, { offsets, rest, scene, held }), selection.value, call),
  );
  return [...prior, ...retained, ...consumed, ...extraProjected];
}

/** Only an unexposed original receiver retains a native copied projection. */
export function quietCopyReceiver(call: CallExpression): boolean {
  const borrowed = borrowedTextCall(call);
  const callee = unwrapped(call.expression);
  const receiver =
    borrowed?.receiver ??
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)
      ? callee.expression
      : undefined);
  if (receiver === undefined) return false;
  const selected = unwrapped(receiver);
  return framedQuietSource(receiver, (name) => name === selected, call.end) !== undefined;
}

/** Each original copied value retains its own selected await and member offsets. */
function heldCopiedSelection(
  selection: Selection,
  query: {
    readonly offsets: readonly number[];
    readonly rest: readonly string[];
    readonly scene: Scene;
    readonly held: Hold;
  },
): readonly HeldImport[] {
  const { value, keys, projected, requiresAwait, mapper } = selection;
  const { offsets, rest, scene, held } = query;
  return offsets.flatMap((offset) => {
    const consumedDepth = projected === true ? Math.max(0, rest.length - keys.length) : 0;
    const prefixDepth = projected === true ? Math.max(0, keys.length - rest.length) : keys.length;
    const context = returnedContext(
      shiftedContext(containedContext(scene), offset + consumedDepth, prefixDepth),
    );
    if (requiresAwait === true && context.awaitedAt?.includes(0) !== true) return [];
    const selectedPath = projected === true ? keys : [...keys, ...rest];
    const mapped =
      mapper === undefined
        ? []
        : mapperThisOrigins(mapper, value, {
            path: selectedPath,
            factory: arrayFromMapper(mapper) !== undefined && factoryEnvironment(mapper),
            functions: mapperInputs(mapper)?.functions ?? [],
            scene: context,
            held,
          });
    return [...held(value, selectedPath, context), ...mapped].map((each): HeldImport => {
      const origin: HeldImport = { ...each, fromCall: true };
      return origin;
    });
  });
}

/** Whole-query broadening keeps the copied element's existing await offset alternatives. */
function copiedOffsets(
  within: boolean,
  by: readonly string[],
  path: readonly string[],
  depth: number,
): readonly number[] {
  return !within && by.length === 0 && numericSelector(path) !== undefined ? [0, 1] : [depth];
}
