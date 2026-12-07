import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { finiteSetPositions } from './framed-set-positions.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import {
  awaitedContext,
  elementContext,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { importedWrappedPromiseInput } from './write-imported-promise-inputs.ts';
import { forwardedRejection } from './write-promise-continuation-inputs.ts';
import { constructedRejections } from './write-promise-executor-rejections.ts';
import { promiseSetInputs } from './write-promise-set-inputs.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** Bounded native Promise batches retain possible original fulfilled element holders. */

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
type BatchKind = 'all' | 'allSettled' | 'race' | 'any';
interface Batch {
  readonly kind: BatchKind;
  readonly input: Expression;
  readonly source?: Expression;
}
interface Selection {
  readonly values: readonly Expression[];
  readonly path: readonly string[];
  readonly consumed: number;
  /** A settlement wrapper's reason is read, alone (`only`) or beside its value (`also`). */
  readonly rejects?: 'only' | 'also';
}
const PROMISES: ReadonlySet<string> = new Set(['Promise']);
const KINDS = ['all', 'allSettled', 'race', 'any'] as const;
const IMPORTED_METHODS = {
  all: new Set(['all']),
  allSettled: new Set(['allSettled']),
  race: new Set(['race']),
  any: new Set(['any']),
} as const;
const BATCHES = {
  all: new Set(['Promise.all']),
  allSettled: new Set(['Promise.allSettled']),
  race: new Set(['Promise.race']),
  any: new Set(['Promise.any']),
} as const;

/** Existing fixed native frames select each original batch input without inventing an iterable. */
function batchInput(call: CallExpression): Batch | undefined {
  for (const kind of KINDS) {
    const input = nativePrefixArguments(call, BATCHES[kind], 1)?.[0];
    if (input !== undefined) return { kind, input };
  }
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  const name = frameMemberName(method);
  const kind = KINDS.find((each) => each === name);
  if (kind === undefined || !framedNativeConstructor(method.expression, PROMISES)) return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  const input = prefix.values[0];
  return input === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
    ? undefined
    : { kind, input };
}

/** Imported methods keep the original list and a deferred native-method identity condition. */
function importedBatchInput(call: CallExpression): Batch | undefined {
  const method = unwrapped(call.expression);
  if (isPropertyAccessExpression(method) || isElementAccessExpression(method)) {
    const kind = KINDS.find((each) => each === frameMemberName(method));
    if (kind !== undefined && functionSources(method.expression).imports.length > 0) {
      const prefix = framedArgumentPrefix(call, call.arguments, 1);
      const input = prefix.values[0];
      if (input !== undefined && !prefix.unknown && (prefix.alternatives?.length ?? 0) === 0)
        return { kind, input, source: method };
    }
  }
  for (const kind of KINDS) {
    const wrapped = importedWrappedPromiseInput(call, IMPORTED_METHODS[kind]);
    if (wrapped !== undefined) return { kind, input: wrapped.value, source: wrapped.source };
  }
  return undefined;
}

/** Every nested imported batch condition accompanies its original selected holder syntax. */
function batchOrigin(each: HeldImport, batch: Batch): HeldImport {
  if (batch.source === undefined) return { ...each, fromCall: true };
  return {
    ...each,
    fromCall: true,
    promiseBatches: [...(each.promiseBatches ?? []), { method: batch.kind, source: batch.source }],
  };
}

/** A finite original input list contributes every possible winner, never a predicted job order. */
function batchValues(call: CallExpression, input: Expression): readonly Expression[] | undefined {
  const values = framedAppliedArguments(call, input);
  if (values === undefined) return undefined;
  const prefix = framedArgumentPrefix(call, values, Infinity);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/** An all result's own element boundary is distinct from each input's fulfilled value. */
function selectedValues(
  batch: Batch,
  values: readonly Expression[],
  path: readonly string[],
): Selection {
  if (batch.kind !== 'all') return { values, path, consumed: 0 };
  const first = path[0];
  if (first === undefined) return { values, path, consumed: 0 };
  if (!/^(?:0|[1-9]\d*)$/u.test(first)) return { values: [], path: [], consumed: 0 };
  const index = Number(first);
  return { values: values.slice(index, index + 1), path: path.slice(1), consumed: 1 };
}

/** Each selected input is fulfilled, while further contained values keep only their own awaits. */
function fulfillmentContext(scene: Scene, consumed: number): Scene {
  const selected = shiftedContext(scene, consumed);
  return returnedContext(awaitedContext(selected, [0, ...(selected.awaitedAt ?? [])]));
}

/** An unread original container fulfills its elements, rather than the iterable value itself. */
function unreadContext(batch: Batch, scene: Scene): Scene {
  const consumed = batch.kind === 'all' ? 1 : 0;
  const selected = shiftedContext(scene, consumed, 1);
  const fulfilled = awaitedContext(selected, [1, ...(selected.awaitedAt ?? [])]);
  return returnedContext(elementContext(fulfilled, true));
}

/** Whole settlement wrappers retain possible values and reasons; a selected one takes its field. */
function settledSelection(
  values: readonly Expression[],
  path: readonly string[],
  scene: Scene,
): Selection {
  const first = path[0];
  if (first === undefined) return { values, path, consumed: 0, rejects: 'also' };
  if (scene.elements === true && (first === 'value' || first === 'reason'))
    return {
      values,
      path: path.slice(1),
      consumed: 1,
      ...(first === 'reason' && { rejects: 'only' as const }),
    };
  if (!/^(?:0|[1-9]\d*)$/u.test(first)) return { values: [], path: [], consumed: 0 };
  const selected = values.slice(Number(first), Number(first) + 1);
  if (path.length === 1) return { values: selected, path: [], consumed: 1, rejects: 'also' };
  if (path[1] === 'value') return { values: selected, path: path.slice(2), consumed: 2 };
  return path[1] === 'reason'
    ? { values: selected, path: path.slice(2), consumed: 2, rejects: 'only' }
    : { values: [], path: [], consumed: 0 };
}

/**
 * What an original input may reject with: the argument of a native `Promise.reject`, also through
 * steps that do not handle it, or what a written construction's executor rejects with.
 */
function rejectedInputs(input: Expression, call: CallExpression): readonly Expression[] {
  const source = framedQuietSource(input, undefined, call.end) ?? unwrapped(input);
  const rejected = isCallExpression(source) ? forwardedRejection(source) : undefined;
  return [...(rejected === undefined ? [] : [rejected]), ...constructedRejections(input)];
}

/** Each selected input fulfills as the batch awaits it, and rejects with its reason as given. */
function selectedOrigins(
  query: { readonly call: CallExpression; readonly batch: Batch },
  selection: Selection,
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const fulfilled =
    selection.rejects === 'only'
      ? []
      : selection.values.flatMap((value) =>
          held(value, selection.path, fulfillmentContext(scene, selection.consumed)),
        );
  const rejected =
    selection.rejects === undefined
      ? []
      : selection.values.flatMap((value) => {
          const context = returnedContext(shiftedContext(scene, selection.consumed));
          return rejectedInputs(value, query.call).flatMap((input) =>
            held(input, selection.path, context),
          );
        });
  return [...fulfilled, ...rejected].map((each) => batchOrigin(each, query.batch));
}

/** Existing all/race/any selections remain unchanged beside settlement value wrappers. */
function batchSelection(
  batch: Batch,
  values: readonly Expression[],
  path: readonly string[],
  scene: Scene,
): Selection {
  return batch.kind === 'allSettled'
    ? settledSelection(values, path, scene)
    : selectedValues(batch, values, path);
}

/** Unread list syntax keeps its array key while consuming only the selected output wrappers. */
function inputPath(
  batch: Batch,
  path: readonly string[],
  scene: Scene,
): { readonly path: readonly string[]; readonly consumed: number } | undefined {
  if (batch.kind !== 'allSettled') return { path: batch.kind === 'all' ? path : [], consumed: 0 };
  const first = path[0];
  if (first === undefined) return { path: [], consumed: 0 };
  const selected = settledSelection([], path, scene);
  if (selected.consumed === 0 || selected.rejects === 'only') return undefined;
  return {
    path: first === 'value' && scene.elements === true ? selected.path : [first, ...selected.path],
    consumed: selected.consumed,
  };
}

/** Settlement fulfillment retains the original list's element boundary after wrapper selection. */
function batchUnreadContext(batch: Batch, scene: Scene, consumed: number): Scene {
  if (batch.kind !== 'allSettled') return unreadContext(batch, scene);
  const selected = shiftedContext(scene, consumed, 1);
  return returnedContext(
    elementContext(awaitedContext(selected, [1, ...(selected.awaitedAt ?? [])]), true),
  );
}

/** Native Set contents add possible values beside the unchanged original iterable fallback. */
function setBatchOrigins(
  query: { readonly call: CallExpression; readonly batch: Batch; readonly path: readonly string[] },
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const inputs = promiseSetInputs(query.call, query.batch.input);
  if (inputs === undefined) return [];
  const selection = batchSelection(query.batch, inputs.values, query.path, scene);
  let values = selection.values;
  const index = query.path[0];
  if (
    index !== undefined &&
    values.length > 0 &&
    (query.batch.kind === 'all' || query.batch.kind === 'allSettled') &&
    /^(?:0|[1-9]\d*)$/u.test(index)
  ) {
    values = inputs.precise
      ? (finiteSetPositions(inputs.values, Number(index), query.call) ?? inputs.values)
      : inputs.values;
  }
  return selectedOrigins(query, { ...selection, values }, scene, held);
}

/** The caller owns the existing call query's stop and broadening; this supplement reuses that scene. */
export function heldByPromiseBatch(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (scene.awaitedAt?.includes(0) !== true) return [];
  const batch = batchInput(call) ?? importedBatchInput(call);
  if (batch === undefined) return [];
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const selecting =
    batch.kind === 'allSettled' && path.length > 0 && by.length === 0
      ? elementContext(scene, true)
      : scene;
  const values = batchValues(call, batch.input);
  if (values === undefined) {
    const original = inputPath(batch, by, selecting);
    const origins =
      original === undefined
        ? []
        : held(batch.input, original.path, batchUnreadContext(batch, selecting, original.consumed));
    return [
      ...origins.map((each): HeldImport => batchOrigin(each, batch)),
      ...setBatchOrigins({ call, batch, path: by }, selecting, held),
    ];
  }
  const selection = batchSelection(batch, values, by, selecting);
  return selectedOrigins({ call, batch }, selection, selecting, held);
}
