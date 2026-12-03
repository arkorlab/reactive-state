import { type Identifier, isIdentifier, isVariableDeclaration } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './uses.ts';
import { type MemberGiven, membersGiven, prototypesGiven } from './write-members.ts';
import { observationPrecedesWrite } from './write-observation-order.ts';
import type { InstanceReceiver } from './write-origin-values.ts';
import { deletionMayPrecede, statementSequencePoint } from './write-property-deletions.ts';

interface ObservedWrites {
  readonly all: readonly MemberGiven[];
  readonly byKey: ReadonlyMap<string | undefined, readonly MemberGiven[]>;
  readonly prototypeChanged: boolean;
}

const WRITES = new WeakMap<InstanceReceiver, ObservedWrites>();

/** The holder and the allocation's own binding may both receive writes before a getter runs. */
function observedWrites(receiver: InstanceReceiver): ObservedWrites {
  const known = WRITES.get(receiver);
  if (known !== undefined) return known;
  const aliases = new Set<Identifier>();
  const alias = unwrapped(receiver.holder);
  if (isIdentifier(alias)) aliases.add(alias);
  const { at, parent } = useOf(receiver.site);
  if (
    isVariableDeclaration(parent) &&
    Object.is(parent.initializer, at) &&
    isIdentifier(parent.name)
  )
    aliases.add(parent.name);
  const position = statementSequencePoint(receiver.observation);
  const mayPrecede = (write: MemberGiven): boolean => {
    const change = write.definedAt ?? write.copiedAt ?? write.value;
    return (
      deletionMayPrecede(statementSequencePoint(change) ?? null, position, receiver.site) &&
      !observationPrecedesWrite(receiver.observation, change, receiver.site)
    );
  };
  const all = new Set<MemberGiven>();
  const byKey = new Map<string | undefined, MemberGiven[]>();
  let prototypeChanged = false;
  for (const name of aliases) {
    prototypeChanged ||= prototypesGiven(name).some((write) => mayPrecede(write));
    for (const write of membersGiven(name)) {
      if (all.has(write) || !mayPrecede(write)) continue;
      all.add(write);
      const key = write.path[0];
      const entries = byKey.get(key) ?? [];
      entries.push(write);
      byKey.set(key, entries);
    }
  }
  const found = { all: [...all], byKey, prototypeChanged };
  WRITES.set(receiver, found);
  return found;
}

export function observedMemberValues(
  receiver: InstanceReceiver,
  key: string | undefined,
): readonly MemberGiven[] {
  const { all, byKey } = observedWrites(receiver);
  return key === undefined ? all : [...(byKey.get(key) ?? []), ...(byKey.get(undefined) ?? [])];
}

export function observedMemberChanged(receiver: InstanceReceiver, key: string): boolean {
  const { byKey, prototypeChanged } = observedWrites(receiver);
  return prototypeChanged || byKey.has(key) || byKey.has(undefined);
}
