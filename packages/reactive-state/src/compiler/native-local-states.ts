import {
  isIdentifier,
  isNumericLiteral,
  isStringLiteral,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import type { Component, OwnedState } from './analyze.ts';
import type { ClientSubtree, PrivateClient, PrivateFields } from './client-subtree.ts';
import type { ClientInput } from './emit-client.ts';
import { INTRINSIC } from './imports.ts';
import { privateClientName } from './read-only-tail.ts';
import type { StateDeclaration } from './statements.ts';

/** A raw primitive can never hold an authority descriptor or a lazy initializer. */
function rawLiteral(state: StateDeclaration): boolean {
  const { input } = state;
  return (
    state.call.typeArguments === undefined &&
    (input.kind === SyntaxKind.FalseKeyword ||
      input.kind === SyntaxKind.TrueKeyword ||
      isStringLiteral(input) ||
      (isNumericLiteral(input) && Number.isFinite(Number(input.text))))
  );
}

/** The intrinsic has no other occurrence that would need its import, even in a computed type. */
function onlyStateCalls(component: Component): boolean {
  const calls = new Set<Node>(
    component.states.flatMap((state) => (state.kind === 'state' ? [state.call.expression] : [])),
  );
  const otherUse = (node: Node): true | undefined => {
    if (isIdentifier(node)) return (node.text === INTRINSIC && !calls.has(node)) || undefined;
    return node.forEachChild(otherUse);
  };
  return otherUse(component.declaration) === undefined;
}

/** A projected hook starts by subscribing to its sole local descriptor, before any application code runs. */
function nextSubscribes(
  input: ClientInput,
  state: StateDeclaration,
  next: OwnedState | undefined,
  projected: ReadonlyMap<string, { file: string }>,
): boolean {
  if (input.sides.sites.length === 0 || next?.kind !== 'hook' || next.call.arguments.length !== 1)
    return false;
  const target = projected.get(next.callee.text);
  const fed = next.hook.feeds.get(0);
  if (target === undefined || fed === undefined) return false;
  const key = next.prefix + fed;
  return (
    input.sides.evaluated.some(
      (entry) => entry.key === key && entry.kind === 'subscription' && entry.lookup === 'local',
    ) &&
    input.component.effects.every(
      (effect) => effect.pos < state.statement.end || effect.end > next.statement.pos,
    ) &&
    input.component.constants.every((statement) => {
      return (
        statement.pos < state.statement.end ||
        statement.end > next.statement.pos ||
        input.sides.dropped.has(statement)
      );
    }) &&
    onlyStateCalls(input.component) &&
    input.packageReact(target.file)
  );
}

/** Browser-owned literals whose final owner keeps an unconditional framework subscription. */
function anchoredLocals(
  input: ClientInput,
  subtree: ClientSubtree | PrivateClient | undefined,
  fields: PrivateFields | undefined,
  projected: ReadonlyMap<string, { file: string }>,
): readonly StateDeclaration[] {
  const { component, sides } = input;
  if (fields !== undefined) {
    // ControlledFields subscribes to the saved input before running the moved draft declaration.
    return 'saved' in fields
      ? [...sides.local].filter((state) => state.statement === fields.draft && rawLiteral(state))
      : [];
  }
  if (
    subtree?.kind === 'private' ||
    subtree?.disclosure !== undefined ||
    subtree?.filteredList !== undefined ||
    subtree?.heading !== undefined
  )
    return [];
  const states: StateDeclaration[] = [];
  let subscribed = false;
  for (const [index, state] of component.states.entries()) {
    if (state.kind !== 'state') continue;
    if (sides.subscriptions.has(state)) subscribed = true;
    else if (
      sides.local.has(state) &&
      rawLiteral(state) &&
      (subscribed || nextSubscribes(input, state, component.states[index + 1], projected))
    )
      states.push(state);
  }
  return states;
}

/** The package React import and calls whose owner keeps observing every live-context refresh. */
export function nativeLocalStates(
  input: ClientInput,
  subtree: ClientSubtree | PrivateClient | undefined,
  fields: PrivateFields | undefined,
  projected: ReadonlyMap<string, { file: string }>,
): { readonly name: string; readonly states: readonly StateDeclaration[] } | undefined {
  if (input.sides.local.size === 0 || input.sides.subscriptions.size === 0) return undefined;
  const states = anchoredLocals(input, subtree, fields, projected);
  if (
    states.length === 0 ||
    /@ts-(?:expect-error|ignore|nocheck)|@jsx(?:importsource|runtime|frag)?\b/iu.test(
      input.component.sourceFile.text,
    ) ||
    !input.packageReact()
  )
    return undefined;
  const name = loweredName(input.component);
  return name === undefined ? undefined : { name, states };
}

/** The name a client imports React's `useState` by, to declare the local states it lowers. */
export function loweredName(component: Component): string | undefined {
  return privateClientName(component, 'useNativeLocalState');
}
