import {
  type ClassDeclaration,
  type ClassLikeDeclaration,
  type ElementAccessExpression,
  type Expression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
  type PropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { keyOf, ownsThis } from './class-member-entries.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { constantKey, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { basesOf } from './instance-fields.ts';
import { assignedTo } from './write-declarations.ts';
import { isStatic } from './write-handed-classes.ts';
import { observedMethodFields } from './write-observed-method-fields.ts';
import {
  elementSource,
  isInstanceReceiver,
  type Source,
  type StaticReadReceiver,
} from './write-origin-values.ts';
import { staticGetterOwner, staticOriginValues } from './write-static-origins.ts';
import { staticOwner } from './write-statics.ts';

/** The class named by a whole constant, including a class expression or an alias of a class. */
function namedClass(value: Expression): ClassLikeDeclaration | undefined {
  const seen = new Set<Expression>();
  let at = unwrapped(value);
  while (isIdentifier(at) && !seen.has(at)) {
    seen.add(at);
    const declaration = frameDeclarationOf(at);
    if (declaration !== undefined && isClassDeclaration(declaration)) {
      return assignedTo(declaration).length === 0 ? declaration : undefined;
    }
    const next = constantInitializer(at);
    if (next === undefined) return undefined;
    at = unwrapped(next);
  }
  return isClassExpression(at) ? at : undefined;
}

/** Static initializers and static getter answers read the class through their own receiver. */
function staticReceiver(
  value: Expression,
  actual?: ClassLikeDeclaration,
): ClassLikeDeclaration | undefined {
  const owner = staticOwner(value);
  if (owner !== undefined) return owner;
  for (let at: Node = value.parent; at.kind !== SyntaxKind.SourceFile; at = at.parent) {
    if (!ownsThis(at)) continue;
    if (!isGetAccessorDeclaration(at) || !isStatic(at)) return undefined;
    const { parent } = at;
    return isClassDeclaration(parent) || isClassExpression(parent) ? (actual ?? parent) : undefined;
  }
  return undefined;
}

const GETTER_READS = new WeakMap<ClassLikeDeclaration, WeakMap<Node, StaticReadReceiver>>();

/** Give recursive getter answers a stable identity at each observed read of their receiver. */
function getterReceiver(
  owner: ClassLikeDeclaration,
  observation: Expression | undefined,
): StaticReadReceiver {
  const cache = GETTER_READS.get(owner) ?? new WeakMap<Node, StaticReadReceiver>();
  const site = observation ?? owner;
  const receiver = cache.get(site) ?? { owner, observation };
  GETTER_READS.set(owner, cache.set(site, receiver));
  return receiver;
}

/** An inherited getter runs with the class that was read as its receiver. */
function selectedSources(
  owner: ClassLikeDeclaration,
  key: string | undefined,
  deep: boolean,
  {
    actual = owner,
    read,
  }: {
    readonly actual?: ClassLikeDeclaration | undefined;
    readonly read?: Expression;
  } = {},
): Source[] {
  return staticOriginValues(owner, key, deep, read).map(({ value, carrier }) => {
    return staticGetterOwner(value) === undefined
      ? elementSource(value, deep || carrier)
      : { node: value, deep: deep || carrier, receiver: getterReceiver(actual, read) };
  });
}

function observedRead(read: Expression, actual: StaticReadReceiver | undefined): Expression {
  if (actual?.observation === undefined) return read;
  const scope = executionOwner(read);
  return isGetAccessorDeclaration(scope) && isStatic(scope) ? actual.observation : read;
}

/** The selected static slot of a source class rather than all the data held by its constructor. */
function selectedStaticRead(
  read: PropertyAccessExpression | ElementAccessExpression,
  deep: boolean,
  actual: StaticReadReceiver | undefined,
): readonly Source[] | undefined {
  const receiver = unwrapped(read.expression);
  const observation = observedRead(read, actual);
  const key = isPropertyAccessExpression(read)
    ? keyOf(read.name)
    : constantKey(read.argumentExpression);
  if (receiver.kind === SyntaxKind.SuperKeyword) {
    const owner = staticReceiver(receiver);
    if (owner === undefined) return undefined;
    const base = basesOf(owner);
    if (base?.other === true) return undefined;
    return (
      base?.classes.flatMap((each) => {
        return selectedSources(each, key, deep, {
          actual: staticReceiver(receiver, actual?.owner),
          read: observation,
        });
      }) ?? []
    );
  }
  const owner =
    receiver.kind === SyntaxKind.ThisKeyword
      ? staticReceiver(receiver, actual?.owner)
      : namedClass(receiver);
  return owner === undefined ? undefined : selectedSources(owner, key, deep, { read: observation });
}

/** Possible origins for the class binding itself and for data reachable through its members. */
export function constructorBindingSources(
  binding: ClassDeclaration,
  deep: boolean,
): readonly Source[] {
  const values = assignedTo(binding).map(({ value, keys }) =>
    elementSource(value, deep || keys.length > 0),
  );
  if (deep) values.push(...selectedSources(binding, undefined, true));
  return values;
}

/** Ordinary member reads follow their holder; a proved static read can select a specific slot. */
export function staticReadSources(
  at: Expression,
  deep: boolean,
  receiver: Source['receiver'],
): readonly Source[] | undefined {
  const actual = isInstanceReceiver(receiver) ? undefined : receiver;
  if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    const key = frameMemberName(at);
    if (key === 'length' && framedWrittenArray(at.expression) !== undefined) return [];
    return (
      selectedStaticRead(at, deep, actual) ?? [
        { node: at.expression, deep: true },
        ...observedMethodFields(at.expression, at, deep, key),
      ]
    );
  }
  if (!isClassExpression(at) && at.kind !== SyntaxKind.ThisKeyword) return undefined;
  const owner = isClassExpression(at) ? at : staticReceiver(at, actual?.owner);
  if (owner === undefined) return undefined;
  if (!deep) return [];
  const options = actual === undefined ? {} : { read: observedRead(at, actual) };
  return selectedSources(owner, undefined, true, options);
}
