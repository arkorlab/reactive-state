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
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import {
  assignArguments,
  assignedSourceMembers,
  assignedUnreadSources,
  assignSource,
} from './write-assign-members.ts';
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
  const result: AssignedResultValue[] = [{ value: target, path }];
  let legacy = legacyPrototypeSlot(target);
  for (const source of given.slice(1)) {
    const members = assignedSourceMembers(target, source);
    for (const member of members) result.push(...selectedCopy(member, path, legacy));
    legacy = nextLegacySlot(legacy, source, members);
  }
  result.push(...unreadCopies(call, path, scene));
  return result;
}

/**
 * What a source read as a spread is read gives each field it may hold; a field of a computed key
 * is one value that may sit under any key, so a copy read at a key reads it as a member. A key the
 * read cannot name (`copy[name]`) is read at the source as it is read at a spread of it, whole, not
 * as the member the selectors below it name.
 */
function unreadCopies(
  call: CallExpression,
  path: readonly string[],
  scene: OriginScene,
): readonly AssignedResultValue[] {
  const [key, ...rest] = path;
  return assignedUnreadSources(call, key).map(({ value, returned, unread }) => {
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
  });
}

type Copied = ReturnType<typeof assignedSourceMembers>[number];

/** Project a copied own field or the object installed by the legacy accessor. */
function selectedCopy(
  member: Copied,
  path: readonly string[],
  legacy: boolean | undefined,
): readonly AssignedResultValue[] {
  const [key, ...rest] = path;
  const { value, key: named, returned } = member;
  const copied = { value, ...(returned === true && { returned: true as const }) };
  const own =
    key === undefined || key === named ? [{ ...copied, path: rest, consumed: 1 as const }] : [];
  if (named !== '__proto__' || legacy === false) return own;
  const inherited = { ...copied, path, consumed: 0 as const };
  if (key !== named) return [...own, inherited];
  const selected = legacyPrototypeSlot(value);
  if (selected === true) return own;
  return legacy === true && selected === false ? [inherited] : [...own, inherited];
}

/** Each source sees the prototype left by all previous assignments. */
function nextLegacySlot(
  legacy: boolean | undefined,
  source: Expression,
  members: readonly Copied[],
): boolean | undefined {
  if (legacy === false) return false;
  const written = assignSource(source);
  if (framedQuietPrimitive(written)) return legacy;
  if (!isObjectLiteralExpression(written)) return undefined;
  const own = unshadowedPrototypeKey(written);
  if (own === true) return legacy;
  if (own === undefined) return undefined;
  const replacements = members
    .filter((each) => each.key === '__proto__')
    .map((each) => {
      const replacement = assignSource(each.value);
      return replacement.kind !== SyntaxKind.NullKeyword && framedQuietPrimitive(replacement)
        ? legacy
        : legacyPrototypeSlot(replacement);
    });
  if (replacements.length === 0) return legacy;
  const [first] = replacements;
  return replacements.every((state) => state === first) && (first === false || legacy === true)
    ? first
    : undefined;
}

const CREATE = new Set(['Object.create']);

/** Whether a read reaches Object.prototype's legacy accessor on the written object. */
function legacyPrototypeSlot(value: Expression): boolean | undefined {
  let at = assignSource(value);
  const visited = new Set<ObjectLiteralExpression>();
  while (isObjectLiteralExpression(at)) {
    if (visited.has(at)) return undefined;
    visited.add(at);
    const ordinary = unshadowedPrototypeKey(at);
    if (ordinary !== true) return ordinary;
    const parent = prototypeInitializer(at);
    if (parent === undefined) return true;
    at = assignSource(parent);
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
