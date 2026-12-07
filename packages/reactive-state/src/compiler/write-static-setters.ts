import {
  type ClassLikeDeclaration,
  type Expression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  type SourceFile,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  type SetAccessorDeclaration,
} from 'typescript/ast';

import { candidatesOf } from './class-candidates.ts';
import { framedMemberNames } from './framed-keys.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { unusedAssignmentDefaults } from './framed-pattern-members.ts';
import { assignedCopyMembers } from './write-assign-members.ts';
import { type InstanceHelper, setterAt } from './write-instance-helper-inputs.ts';
import { ownsStaticAccessor, staticSetters } from './write-instance-prototype-entries.ts';
import { memberPatternTargets } from './write-member-patterns.ts';
import {
  type MemberGiven,
  nativeMemberDefinitions,
  type StaticSite,
  staticMethodWrites,
} from './write-members.ts';
import { propertyDeletions } from './write-property-deletions.ts';
import { reflectedSetMembers } from './write-reflect-members.ts';
import { staticWriteInputs } from './write-static-inputs.ts';

export interface StaticReceiver {
  readonly owner: ClassLikeDeclaration;
  readonly lookup: ClassLikeDeclaration;
}

export type StaticReceivers = (value: Expression | undefined) => readonly StaticReceiver[];

interface SetterWork {
  readonly owner: ClassLikeDeclaration | undefined;
  readonly method: SetAccessorDeclaration;
  readonly frame: InstanceHelper;
  readonly patternTarget?: Expression;
}

interface Assignment {
  readonly patternTarget?: Expression;
  readonly target: Expression;
  readonly lookup: Expression;
  readonly keys: readonly string[] | undefined;
  readonly value: Expression;
}

/** Ordinary sets can enter a static accessor. Native own-property definitions bypass it. */
function assignments(site: StaticSite, caller: InstanceHelper | undefined): readonly Assignment[] {
  if (!isBinaryExpression(site)) {
    const reflected = reflectedSetMembers(site);
    if (reflected.length > 0)
      return reflected.map(({ target, lookup, key, value }) => {
        return {
          target,
          lookup,
          keys: key === undefined ? undefined : [key],
          value,
        };
      });
    return assignedCopyMembers(site).map(({ target, key, value }) => {
      return {
        target,
        lookup: target,
        keys: [key],
        value,
      };
    });
  }
  const skipped = new Set(unusedAssignmentDefaults(site, framedQuietData));
  return memberPatternTargets(site.left, site.right).flatMap(({ target, values }) => {
    if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return [];
    const keys = framedMemberNames(target);
    const receiver = target.expression;
    return values.flatMap((given) => {
      if (skipped.has(given.value)) return [];
      const inputs =
        given.keys.length === 0 ? [given] : staticWriteInputs({ ...given, path: [] }, caller, site);
      return inputs.map(({ value }) => {
        return {
          target: receiver,
          lookup: receiver,
          keys,
          value,
          patternTarget: target,
        };
      });
    });
  });
}

export function staticSetterWork(
  site: StaticSite,
  receivers: StaticReceivers,
  names: ReadonlySet<string | undefined>,
  caller: InstanceHelper | undefined,
): readonly SetterWork[] {
  if (names.size === 0) return [];
  const result: SetterWork[] = [];
  const writes = assignments(site, caller);
  for (const write of writes) {
    const targets = selectedSetters(write, receivers, names);
    for (const { method, owner } of targets) {
      const source = { value: write.value };
      const frames = setterAt(method, { target: site, source, caller }, new Map());
      for (const frame of frames)
        result.push({
          owner,
          method,
          frame,
          ...(write.patternTarget !== undefined && { patternTarget: write.patternTarget }),
        });
    }
  }
  return result;
}

function selectedSetters(
  { target, lookup, keys }: Assignment,
  receivers: StaticReceivers,
  names: ReadonlySet<string | undefined>,
): readonly Pick<SetterWork, 'owner' | 'method'>[] {
  const selected =
    keys?.filter((key) => names.has(key) || names.has(undefined)) ??
    [...names].filter((key) => key?.startsWith('#') !== true);
  if (selected.length === 0) return [];
  const actuals = receivers(target);
  const lookups = target === lookup ? actuals : receivers(lookup);
  return lookups.flatMap((home) => {
    const owners = target === lookup ? [home.owner] : actuals.map(({ owner }) => owner);
    const methods = new Set(
      selected.flatMap((key) =>
        staticSetters(home.lookup, key).bodies.filter(isSetAccessorDeclaration),
      ),
    );
    return [...methods].flatMap((method) => owners.map((owner) => ({ owner, method })));
  });
}

const REDEFINED = new WeakMap<SourceFile, ReadonlySet<string | undefined>>();

/** A class accessor can no longer prove a blocked raw assignment when its descriptor may change. */
function changedDescriptors(file: SourceFile): ReadonlySet<string | undefined> {
  const cached = REDEFINED.get(file);
  if (cached !== undefined) return cached;
  const { written, unread } = propertyDeletions(file);
  const keys = new Set(unread.keys());
  for (const use of written) {
    const names = use.names ?? [undefined];
    for (const key of names) keys.add(key);
  }
  const { calls } = staticMethodWrites(file);
  for (const site of calls) {
    if (!isCallExpression(site)) continue;
    const definitions = nativeMemberDefinitions(site);
    for (const definition of definitions) keys.add(definition.key);
  }
  REDEFINED.set(file, keys);
  return keys;
}

/** Setting a declared accessor does not directly store the argument under the accessor's name. */
export function consumedStaticInput(owner: ClassLikeDeclaration, write: MemberGiven): boolean {
  const [key] = write.path;
  if (
    key === undefined ||
    write.path.length !== 1 ||
    (write.writtenAt === undefined && write.copiedAt === undefined)
  )
    return false;
  if (write.lookup === undefined) {
    if (!staticSetters(owner, key).handled) return false;
  } else {
    const { values, unresolved } = candidatesOf(write.lookup);
    if (
      unresolved ||
      values.length === 0 ||
      values.some((value) => {
        if (!isClassDeclaration(value) && !isClassExpression(value)) return true;
        const lookup = staticSetters(value, key);
        return !lookup.handled && (lookup.opaqueStore || !ownsStaticAccessor(owner, key));
      })
    )
      return false;
  }
  const changed = changedDescriptors(owner.getSourceFile());
  return !changed.has(key) && !changed.has(undefined);
}
