import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isObjectLiteralExpression,
  type ObjectLiteralExpression,
  isSpreadAssignment,
  SyntaxKind,
} from 'typescript/ast';

import { isPrototypeEntry, prototypeInitializer } from './exported-prototypes.ts';
import { assignArguments, assignedCopyMembers } from './write-assign-members.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  containedContext,
  heldByCall,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { memberName } from './write-declarations.ts';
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
  const assigned = assignedResultValues(call, path);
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
      if (named !== '__proto__') return own;
      const legacy = legacyPrototypeSlot(target);
      if (legacy === false) return own;
      const inherited = { ...copied, path, consumed: 0 as const };
      if (key !== named) return [...own, inherited];
      const selected = legacyPrototypeSlot(value);
      if (selected === true) return own;
      return legacy === true && selected === false ? [inherited] : [...own, inherited];
    }),
  ];
}

const CREATE = new Set(['Object.create']);

/** Whether a read reaches Object.prototype's legacy accessor on the written object. */
function legacyPrototypeSlot(value: Expression): boolean | undefined {
  let at = value;
  while (isObjectLiteralExpression(at)) {
    const ordinary = unshadowedPrototypeKey(at);
    if (ordinary !== true) return ordinary;
    const parent = prototypeInitializer(at);
    if (parent === undefined) return true;
    at = parent;
  }
  if (isCallExpression(at)) {
    const args = nativePrefixArguments(at, CREATE, 1);
    if (args?.[0]?.kind === SyntaxKind.NullKeyword) return false;
  }
  return at.kind === SyntaxKind.NullKeyword ? false : undefined;
}

/** A literal's own __proto__ data or accessors take precedence over its prototype chain. */
function unshadowedPrototypeKey(object: ObjectLiteralExpression): boolean | undefined {
  let unknown = false;
  for (const field of object.properties) {
    if (isSpreadAssignment(field)) unknown = true;
    else if (!isPrototypeEntry(field)) {
      const key = memberName(field.name);
      if (key === '__proto__') return false;
      unknown ||= key === undefined;
    }
  }
  return unknown ? undefined : true;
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
