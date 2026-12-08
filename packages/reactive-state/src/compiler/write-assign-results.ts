import { type CallExpression, type Expression } from 'typescript/ast';

import {
  assignArguments,
  assignedCopyMembers,
  assignedUnreadSources,
} from './write-assign-members.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  containedContext,
  heldByCall,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { heldByDefinedResult } from './write-defined-results.ts';
import { fromCreatedGetter, type HeldImport } from './write-import-origins.ts';
import { afterMember, type MemberGiven } from './write-members.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { heldByPrototypeResult } from './write-prototype-results.ts';

/** Native assign returns its original target and copies own literal data references into it. */

interface AssignedResultValue {
  readonly value: Expression;
  readonly path: readonly string[];
  readonly consumed?: 0 | 1;
  readonly returned?: true;
}

type OriginScene = Parameters<typeof containedContext>[0];
const LOCKS: ReadonlySet<string> = new Set([
  'Object.freeze',
  'Object.preventExtensions',
  'Object.seal',
]);

/** The native result adds retained references beside source helpers in the original Scene order. */
export function heldByAssignedResult(
  call: CallExpression,
  path: readonly string[],
  scene: OriginScene,
  held: (value: Expression, keys: readonly string[], scene: OriginScene) => readonly HeldImport[],
): readonly HeldImport[] | undefined {
  const assigned = assignedResultValues(call, path, scene);
  if (assigned === undefined)
    return (
      heldByPrototypeResult(call, path, scene, held) ?? heldByDefinedResult(call, path, scene, held)
    );
  return [
    ...heldByCall(call, path, scene, held),
    ...assigned.flatMap(({ value, path: rest, consumed, returned }) => {
      const context =
        consumed === undefined ? scene : shiftedContext(containedContext(scene), consumed);
      const origins = held(value, rest, returned === true ? returnedContext(context) : context);
      return returned === true ? origins.map((each) => fromCreatedGetter(each)) : origins;
    }),
  ];
}

/** Original target identity and fixed selected copied fields remain separate source nodes. */
function assignedResultValues(
  call: CallExpression,
  path: readonly string[],
  scene: OriginScene,
): readonly AssignedResultValue[] | undefined {
  const locked = nativePrefixArguments(call, LOCKS, 1);
  if (locked !== undefined) {
    const target = locked[0];
    return target === undefined ? [] : [{ value: target, path }];
  }
  const given = assignArguments(call);
  if (given === undefined) return undefined;
  const target = given[0];
  if (target === undefined) return [];
  const [key, ...rest] = path;
  return [
    { value: target, path },
    ...assignedCopyMembers(call).flatMap(({ key: named, value, returned }) => {
      const copied = { value, ...(returned === true && { returned: true as const }) };
      const own =
        key === undefined || key === named ? [{ ...copied, path: rest, consumed: 1 as const }] : [];
      return named === '__proto__' ? [...own, { ...copied, path, consumed: 0 as const }] : own;
    }),
    // What a source read as a spread is read gives each field it may hold; a field of a computed
    // key is one value that may sit under any key, so a copy read at a key reads it as a member.
    // A key the read cannot name (`copy[name]`) is read at the source as it is read at a spread of
    // it, whole, not as the member the selectors below it name.
    ...assignedUnreadSources(call, key).map(({ value, returned, unread }) => {
      if (unread !== true)
        return {
          value,
          ...(returned === true && { returned: true as const }),
          path: rest,
          consumed: 1 as const,
        };
      return key === undefined && scene.unread?.offset !== 0
        ? { value, path: [], consumed: 1 as const }
        : { value, path, consumed: 0 as const };
    }),
  ];
}

/** Indexed member writes retain the original getter-answer view beside unchanged data selections. */
export function heldByAssignedMember(
  given: MemberGiven,
  path: readonly string[],
  scene: OriginScene,
  held: (value: Expression, keys: readonly string[], scene: OriginScene) => readonly HeldImport[],
): readonly HeldImport[] {
  const rest = afterMember(path, given.path);
  if (rest === undefined) return [];
  const context = given.returned === true ? containedContext(scene) : scene;
  const selected = shiftedContext(context, path.length - rest.length, given.keys.length);
  const origins = held(
    given.value,
    knownKeys([...given.keys, ...rest]),
    given.returned === true ? returnedContext(selected) : selected,
  );
  return given.returned === true ? origins.map((each) => fromCreatedGetter(each)) : origins;
}
