import {
  type BindingElement,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isIdentifier,
  type Node,
  type VariableDeclaration,
} from 'typescript/ast';

import { frameMemberName } from './framed-bindings.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { answersOf } from './kept-code.ts';
import { selectedValue } from './middleware-selections.ts';
import { bindingIdentifiers } from './scope.ts';
import { bindingDefaultOrigins } from './write-constructor-inputs.ts';
import type { Callees } from './write-handed-formals.ts';
import { type GetterRead, selectedGetterRead } from './write-instance-getter-reads.ts';
import { membersGiven } from './write-members.ts';
import { observedWholeMethodFields } from './write-observed-method-fields.ts';
import {
  type Source,
  assignedOrigins,
  collectionSource,
  elementSource,
} from './write-origin-values.ts';
import type { Reached } from './write-recursive-answers.ts';
import { givenValue } from './write-untraced-answers.ts';
import { observedCollectionValues } from './write-untraced-arguments.ts';

/** Ordered binding elements preserve object rest and distinguish array iteration from property lookup. */
function bindingPath(declaration: VariableDeclaration, name: string): BindingElement[] {
  const identifier = bindingIdentifiers(declaration.name).find((each) => each.text === name);
  const path: BindingElement[] = [];
  let at = identifier?.parent;
  while (at !== undefined && isBindingElement(at)) {
    path.push(at);
    at = at.parent.parent;
  }
  return path.toReversed();
}

interface BindingRead {
  readonly receiver: Source['receiver'];
  readonly answer: Node | undefined;
  readonly callees: Callees;
}

/** A closed literal answer may prove that a selected child contains only fresh data. */
function nestedRead(read: GetterRead, remaining: readonly BindingElement[]): GetterRead {
  if (remaining.length === 0 || read.unread) return read;
  const keys: string[] = [];
  for (const element of remaining) {
    const key = isArrayBindingPattern(element.parent)
      ? String(element.parent.elements.indexOf(element))
      : frameMemberName(element);
    if (key === undefined || element.dotDotDotToken !== undefined) return { ...read, unread: true };
    keys.push(key);
  }
  const fresh = read.answers.every(({ getter }) => {
    return answersOf(getter).every((answer) => {
      if (framedQuietData(answer)) return true;
      const selected = givenValue({ value: answer, keys });
      return selected !== undefined && framedQuietData(selected);
    });
  });
  return { ...read, answers: [], unread: !fresh };
}

/** An object binding invokes the selected instance getter at the time its initializer is unpacked. */
export function bindingGetterRead(
  declaration: VariableDeclaration,
  name: string,
  callees: Callees,
  context: Omit<BindingRead, 'callees'>,
): GetterRead | undefined {
  const observation = declaration.initializer;
  if (observation === undefined || isIdentifier(declaration.name)) return undefined;
  const path = bindingPath(declaration, name);
  const access = { ...context, callees };
  const primary = readPath(observation, path, observation, access);
  const applicable = new Set(
    bindingDefaultOrigins(declaration, name).map((origin) => origin.initializer),
  );
  const defaults: GetterRead[] = [];
  for (const [index, element] of path.entries()) {
    const value = element.initializer;
    if (value === undefined || !applicable.has(value)) continue;
    const read = readPath(value, path.slice(index + 1), observation, access);
    if (read !== undefined) defaults.push(read);
  }
  if (defaults.length === 0) return primary;
  return {
    answers: [...(primary?.answers ?? []), ...defaults.flatMap((read) => read.answers)],
    unread: primary?.unread === true || defaults.some((read) => read.unread),
    exclusive: primary?.exclusive === true,
    autoAccessors: [],
  };
}

function readPath(
  initial: Expression,
  path: readonly BindingElement[],
  observation: Expression,
  { callees, receiver, answer }: BindingRead,
): GetterRead | undefined {
  let holder: Expression | undefined = initial;
  for (const [index, element] of path.entries()) {
    if (holder === undefined || element.dotDotDotToken !== undefined) break;
    const pattern = element.parent;
    let key: string | undefined;
    if (isArrayBindingPattern(pattern)) {
      const tuple = constantOrigin(holder);
      if (tuple === undefined || !isArrayLiteralExpression(tuple)) break;
      key = String(pattern.elements.indexOf(element));
    } else {
      key = frameMemberName(element);
      const read = selectedGetterRead({ holder, key, observation }, callees, receiver, answer);
      if (read !== undefined && (read.unread || read.answers.length > 0))
        return nestedRead(read, path.slice(index + 1));
    }
    holder = key === undefined ? undefined : selectedValue(holder, [key]);
  }
  return undefined;
}

/** Keep the initializer, replacement assignments and defaults from which this binding can read. */
export function variableSources(
  declaration: VariableDeclaration,
  at: Identifier,
  source: Source,
  getter: readonly Source[] | undefined,
): Source[] {
  const { initializer } = declaration;
  const { deep } = source;
  const whole = isIdentifier(declaration.name);
  const awaited = whole && source.awaited === true;
  const part = deep || !whole;
  const sources: Source[] = [...(getter ?? [])];
  if (getter === undefined && initializer !== undefined)
    sources.push({ node: initializer, deep: part, awaited });
  for (const given of assignedOrigins(declaration, at, deep))
    sources.push({
      node: given.value,
      deep: part || given.keys.length > 0,
      awaited: awaited && given.keys.length === 0,
    });
  if (!isIdentifier(declaration.name)) {
    for (const origin of bindingDefaultOrigins(declaration, at.text))
      if (deep || !origin.rest) sources.push(elementSource(origin.value, deep || origin.deep));
  }
  return sources;
}

/** A deep read may reach any member, including one written through a descendant path. */
export function withMemberSources(
  at: Identifier,
  { deep, collectionFrame }: Source,
  sources: Source[],
  reached: Reached = 'none',
): { sources: Source[]; reached: Reached } {
  if (deep) {
    for (const given of membersGiven(at)) sources.push({ node: given.value, deep: true });
    sources.push(...observedWholeMethodFields(at));
    const mutations = observedCollectionValues(at, collectionFrame ?? undefined);
    for (const mutation of mutations) sources.push(collectionSource(mutation));
  }
  return { sources, reached };
}
