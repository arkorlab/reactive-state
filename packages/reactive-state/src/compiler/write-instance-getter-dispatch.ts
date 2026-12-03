import {
  type ClassLikeDeclaration,
  type Expression,
  type Node,
  SyntaxKind,
  isArrowFunction,
  type GetAccessorDeclaration,
  type Identifier,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isIdentifier,
  isGetAccessorDeclaration,
  isSetAccessorDeclaration,
  isMethodDeclaration,
  isPropertyDeclaration,
  isVariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { keyOf, thisOwner } from './class-member-entries.ts';
import { basesOf, constructorOf, instanceFields } from './instance-fields.ts';
import { answersOf } from './kept-code.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';
import type { InstanceReceiver } from './write-origin-values.ts';

const DATA_KEYS = new WeakMap<ClassLikeDeclaration, ReadonlySet<string | undefined>>();

/** A getter and its lexical arrows share this; an ordinary nested function binds its own. */
export function getterOwnsThis(at: Expression, answer: Node | undefined): boolean {
  return at.kind === SyntaxKind.ThisKeyword && getterScope(at, answer) !== undefined;
}

export function getterScope(
  at: Expression,
  answer: Node | undefined,
): GetAccessorDeclaration | undefined {
  if (answer === undefined) return undefined;
  const owner = thisOwner(at);
  if (owner === undefined || !isGetAccessorDeclaration(owner)) return undefined;
  return owner === answer || (isArrowFunction(answer) && thisOwner(answer) === owner)
    ? owner
    : undefined;
}

/** A definite named getter supplies the whole answer unless an ordinary data property can also win. */
export function onlyInstanceGetter(
  key: string | undefined,
  getters: readonly GetAccessorDeclaration[],
  { site, holder }: InstanceReceiver,
): boolean {
  if (key === undefined || getters.every((getter) => keyOf(getter.name) !== key)) return false;
  const target = isCallExpression(site) ? site.arguments[0] : site.expression;
  if (target === undefined || (isCallExpression(site) && site.arguments[2] !== undefined))
    return false;
  const { values, unresolved } = candidatesOf(target);
  const [actual] = values;
  if (unresolved || actual === undefined || values.length !== 1) return false;
  if (!isClassDeclaration(actual) && !isClassExpression(actual)) return false;
  const alias = unwrapped(holder);
  if (isIdentifier(alias) && changesMember(alias, key)) return false;
  const local = site.parent;
  if (isVariableDeclaration(local) && isIdentifier(local.name) && changesMember(local.name, key))
    return false;
  const keys = possibleDataKeys(actual);
  return !keys.has(undefined) && !keys.has(key);
}

function changesMember(alias: Identifier, key: string): boolean {
  return (
    prototypesGiven(alias).length > 0 ||
    membersGiven(alias).some(({ path }) => {
      const [first] = path;
      return first === key || first === undefined;
    })
  );
}

/** Each construction class indexes possible own data and prototype changes once for every getter key. */
function possibleDataKeys(actual: ClassLikeDeclaration): ReadonlySet<string | undefined> {
  const known = DATA_KEYS.get(actual);
  if (known !== undefined) return known;
  const keys = new Set<string | undefined>();
  const seen = new Set<ClassLikeDeclaration>();
  for (let owner: ClassLikeDeclaration | undefined = actual; owner !== undefined;) {
    if (seen.has(owner) || !recordDataKeys(owner, actual, keys)) {
      keys.add(undefined);
      break;
    }
    seen.add(owner);
    const bases = basesOf(owner);
    if (bases === undefined) break;
    if (bases.other || bases.classes.length !== 1) {
      keys.add(undefined);
      break;
    }
    [owner] = bases.classes;
  }
  DATA_KEYS.set(actual, keys);
  return keys;
}

function recordDataKeys(
  owner: ClassLikeDeclaration,
  actual: ClassLikeDeclaration,
  keys: Set<string | undefined>,
): boolean {
  const ctor = constructorOf(owner);
  if (ctor !== undefined && answersOf(ctor).length > 0) return false;
  const fields = instanceFields(owner, actual);
  if (fields === undefined) return false;
  for (const field of fields) keys.add(field.keys[0]);
  if (
    owner.members.some((member) => {
      return (
        (isPropertyDeclaration(member) ||
          isGetAccessorDeclaration(member) ||
          isSetAccessorDeclaration(member) ||
          isMethodDeclaration(member)) &&
        keyOf(member.name) === undefined
      );
    })
  )
    return false;
  const writes = owner.name === undefined ? [] : membersGiven(owner.name);
  for (const { path } of writes) if (path[0] === 'prototype') keys.add(path[1]);
  return true;
}
