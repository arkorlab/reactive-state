import {
  type Expression,
  isCallExpression,
  isIdentifier,
  isNewExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { functionSources } from './cross-functions.ts';
import type { AssignedFrameSource } from './framed-assignment-patterns.ts';
import { framedSelectedMembers } from './framed-forwarded-selections.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedObjectSources } from './framed-object-members.ts';
import { heldByAbortReason } from './write-abort-reason-origins.ts';
import { membersOff } from './write-await-selections.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  awaitedContext,
  callableAnswers,
  containedContext,
  elementContext,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { returnedArguments } from './write-return-arguments.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const EVENT_FIELDS = new Map([
  ['data', new Set(['MessageEvent'])],
  ['detail', new Set(['CustomEvent'])],
]);
const REFLECT = new Set(['Reflect']);

/** Keep the existing abort origins before adding the selected CustomEvent payload. */
export function heldByEventPayload(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  return [
    ...heldByAbortReason(value, path, scene, held),
    ...heldByCustomEventDetail(value, path, scene, held),
  ];
}

/** A selected native event payload retains the original value, not the event shell. */
function heldByCustomEventDetail(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const selection = membersOff(value, scene.awaitedAt ?? []);
  const keys = [...selection.keys, ...path];
  if (keys.includes(undefined))
    return heldByUnknownEvent({ selection, keys, point: value, scene, held });
  const known = keys.filter((key): key is string => key !== undefined);
  const sources = eventPayloadSources(selection.of, known);
  const marker = `custom-event-detail:${originQuery(path, scene)}`;
  if (scene.get(value)?.has(marker) === true) return [];
  const context = returnedContext(awaitedContext(scene, selection.awaitedAt));
  context.set(value, new Set([...(context.get(value) ?? []), marker]));
  const direct = sources.flatMap((source) => {
    const consumed = Math.max(0, known.length - source.keys.length);
    return held(source.value, source.keys, shiftedContext(context, consumed));
  });
  const call = unwrapped(selection.of);
  if (!isCallExpression(call)) return direct;
  const answers = functionSources(call.expression).functions.flatMap((fn) => {
    return callableAnswers(fn, context.awaitedAt?.includes(0) === true).flatMap((answer) => {
      return eventPayloadSources(unwrapped(answer), known).flatMap((source) => {
        const formal = unwrapped(source.value);
        if (!isIdentifier(formal)) return [];
        const selected = shiftedContext(context, Math.max(0, known.length - source.keys.length));
        return returnedArguments(
          fn,
          source.value,
          { call, borrowed: false },
          { path: source.keys },
        ).flatMap(({ value: actual, path: prefix, consumed = 0, contained }) => {
          const shifted = shiftedContext(selected, consumed, prefix.length);
          const next = contained === true ? containedContext(shifted) : shifted;
          return held(actual, [...prefix, ...source.keys.slice(consumed)], returnedContext(next));
        });
      });
    });
  });
  return [...direct, ...answers];
}

/** An unknown descendant key retains each written payload member and its remaining path. */
function heldByUnknownEvent({
  selection,
  keys,
  point,
  scene,
  held,
}: {
  selection: ReturnType<typeof membersOff>;
  keys: readonly (string | undefined)[];
  point: Expression;
  scene: Scene;
  held: Hold;
}): readonly HeldImport[] {
  const prefix = knownKeys(keys);
  if (prefix.length === 0) return [];
  const suffix = keys.slice(prefix.length + 1);
  const marker = `custom-event-unknown:${JSON.stringify(keys)}:${originQuery(prefix, scene)}`;
  if (scene.get(point)?.has(marker) === true) return [];
  const awaited = awaitedContext(scene, selection.awaitedAt);
  const context = returnedContext(shiftedContext(awaited, prefix.length + 1));
  context.set(point, new Set([...(context.get(point) ?? []), marker]));
  const nested = elementContext(context, suffix.includes(undefined));
  const selectedMembers = (value: Expression, path: readonly string[], next: Scene) => {
    const members = framedSelectedMembers(value, path, point);
    return members.flatMap((member) =>
      held(member.value, [...member.keys, ...knownKeys(suffix)], next),
    );
  };
  const direct = eventPayloadSources(selection.of, prefix).flatMap((source) =>
    selectedMembers(source.value, source.keys, nested),
  );
  const call = unwrapped(selection.of);
  if (!isCallExpression(call)) return direct;
  const answers = functionSources(call.expression).functions.flatMap((fn) => {
    return callableAnswers(fn, awaited.awaitedAt?.includes(0) === true).flatMap((answer) => {
      return eventPayloadSources(unwrapped(answer), prefix).flatMap((source) => {
        if (!isIdentifier(unwrapped(source.value))) return [];
        return returnedArguments(
          fn,
          source.value,
          { call, borrowed: false },
          { path: source.keys },
        ).flatMap(({ value: actual, path: actualPath, consumed = 0, contained }) => {
          const shifted = shiftedContext(nested, consumed, actualPath.length);
          const next = contained === true ? containedContext(shifted) : shifted;
          return selectedMembers(actual, [...actualPath, ...source.keys.slice(consumed)], next);
        });
      });
    });
  });
  return [...direct, ...answers];
}

/** A proven native constructed event retains the original options payload and remaining path. */
function eventPayloadSources(
  value: Expression,
  keys: readonly string[],
): readonly AssignedFrameSource[] {
  const field = keys[0];
  const constructors = EVENT_FIELDS.get(field ?? '');
  if (field === undefined || constructors === undefined) return [];
  if (!isCallExpression(value) && !isNewExpression(value)) return [];
  const frame = framedNativeArguments(value, constructors);
  if (frame?.constructed !== true || frame.args === undefined) return [];
  if (!unchangedNativeBind(frame.target, value, constructors)) return [];
  if (
    isCallExpression(value) &&
    globalPathOf(unwrapped(value.expression))?.join('.') === 'Reflect.construct' &&
    !unchangedNativeBind(value.expression, value, REFLECT)
  )
    return [];
  const prefix = framedArgumentPrefix(value, frame.args, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return [];
  const options = prefix.values[1];
  if (options === undefined) return [];
  const selected = [field, ...keys.slice(1)];
  return framedObjectSources(options, selected) ?? [{ value: options, keys: selected }];
}
