import {
  isArrayLiteralExpression,
  isIdentifier,
  isReturnStatement,
  type VariableStatement,
} from 'typescript/ast';

import type { Component, HookCall } from './analyze.ts';
import { scalarClientProp } from './independent-controls.ts';
import { uncast } from './page-values.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';
import type { Site } from './sites.ts';

type SeedProp = NonNullable<ReturnType<typeof scalarClientProp>>;

/** Inputs and runtime work that must stay in the public client. */
interface RegionOwner {
  readonly statements: ReadonlySet<VariableStatement>;
  readonly props: readonly SeedProp[];
  readonly sites: ReadonlySet<Site['element']>;
}

/** Skipping a parent render is observable if a custom hook runs any other application code. */
export function stateOnlyHook({ hook }: HookCall): boolean {
  const { declaration, feeds, items, states } = hook;
  const [state] = states;
  const body = declaration.body?.statements;
  const returned = body?.[1];
  if (
    returned === undefined ||
    state?.kind !== 'state' ||
    hook.module.intrinsic === undefined ||
    declaration.parameters.length !== 1 ||
    feeds.get(0) !== state.value.text ||
    body?.length !== 2 ||
    body[0] !== state.statement ||
    !isReturnStatement(returned) ||
    returned.expression === undefined ||
    !isArrayLiteralExpression(uncast(returned.expression))
  )
    return false;
  // A fed parameter is required, has no default and is read only by its state.
  return (
    items.size === 2 &&
    items.get('0')?.value === state.value.text &&
    items.get('1')?.setter?.key === state.value.text
  );
}

export function regionOwner(component: Component, sides: Sides): RegionOwner | undefined {
  const evaluated = new Set(sides.evaluated.map(({ state }) => state));
  if (
    sides.evaluated.some((entry) => canBindField(entry)) ||
    // A subsequent browser-initialized framework state may lower to React's useState only
    // alongside the framework subscription that keeps its owner subscribed to the live context.
    (evaluated.size > 0 && sides.local.size > 0) ||
    component.states.some(
      (state) => state.kind === 'hook' && (!evaluated.has(state) || !stateOnlyHook(state)),
    )
  )
    return undefined;

  const keys = new Set(sides.evaluated.map((entry) => entry.key));
  for (const site of sides.sites) {
    if (
      !site.child ||
      site.conditions.length > 0 ||
      site.list !== undefined ||
      site.sent.length === 0 ||
      site.sent.some((input) => !keys.has(input.key))
    )
      return undefined;
  }

  const props = new Map<string, SeedProp>();
  for (const { input } of sides.evaluated) {
    // localRenderProof checks primitive initializers and each caller's state/setter tuple.
    if (!isIdentifier(input) || props.has(input.text)) continue;
    if (sides.browser.values.has(input.text)) return undefined;
    const source = component.props.find((prop) => prop.local.text === input.text);
    const prop = source === undefined ? undefined : scalarClientProp(component, source);
    if (prop === undefined) return undefined;
    props.set(input.text, prop);
  }
  return {
    props: [...props.values()],
    sites: new Set(sides.sites.map((site) => site.element)),
    statements: new Set([...evaluated].map((state) => state.statement)),
  };
}
