import type { Identifier, Node, VariableStatement } from 'typescript/ast';

import type { Component } from './analyze.ts';
import { standsIn } from './boundary-legality-reading.ts';
import { displayScalar } from './client-constant-placement.ts';
import { bindingsOf, type ComponentBindings } from './component-bindings.ts';
import { scalarClientProp } from './independent-controls.ts';
import { isTextRead, readsNamedBinding, type TextProp } from './jsx-text-props.ts';
import { bounded } from './public-boundaries.ts';
import { hooksCalled } from './render-hooks.ts';
import type { Sides } from './sides.ts';
import { writeOf } from './write-targets.ts';

/** A prop in the part already. No new field crosses either boundary. */
type Input = NonNullable<ReturnType<typeof scalarClientProp>>;

/**
 * An optional placement of display-only calculations in the view. Use the original nodes for
 * printing, grouping and costing. The view renders just the reads on the representative exit.
 */
export interface ViewDisplay {
  readonly statements: ReadonlySet<VariableStatement>;
  readonly reads: ReadonlySet<Identifier>;
  readonly inputs: readonly TextProp[];
  readonly text: ReadonlyMap<Identifier, number>;
  /** Generated locals for both declarations and references. */
  readonly names: ReadonlyMap<Node, string>;
  /** Each read in the moved code of a scalar in the part. */
  readonly props: ReadonlyMap<Node, Input>;
}

const ENCODING = new TextEncoder();

/** The widest possible spelling of a display value. Flight escapes an initial dollar. */
function width(value: boolean | number | string | null): number {
  if (typeof value === 'number' && !Number.isFinite(value)) return Infinity;
  const extra = typeof value === 'string' && value.startsWith('$') ? 1 : 0;
  return ENCODING.encode(JSON.stringify(value)).byteLength + extra;
}

interface Calculation {
  readonly statement: VariableStatement;
  readonly binding: Identifier;
  readonly uses: readonly Identifier[];
  readonly bytes: number;
}

/** Only unconditional calculations made after the last hook, over props and earlier results. */
function calculations(
  component: Component,
  sides: Sides,
  inputs: ReadonlyMap<Identifier, Input>,
  { bindingAt, definitions, typeAt }: ComponentBindings,
): Calculation[] {
  const typed = new Set(typeAt.values());
  const last = Math.max(
    component.firstClient?.end ?? Infinity,
    ...component.states.map((state) => state.statement.end),
    ...component.effects.map((effect) => effect.end),
    ...component.constants
      .filter((node) => component.native.has(node) || hooksCalled(node).length > 0)
      .map((node) => node.end),
  );
  const statements = [
    ...component.constants.filter((node) => node.pos >= last && !sides.dropped.has(node)),
    ...(component.render?.unconditional ?? []),
  ];
  const known = new Map<Identifier, number>();
  const chosen: Calculation[] = [];
  for (const node of statements) {
    const entry = displayScalar(node, component);
    if (!entry) continue;
    const { binding, statement, uses, values } = entry;
    if (typed.has(binding) || definitions.get(binding) !== statement) continue;
    if (
      !uses.every((read) => {
        const source = bindingAt.get(read);
        return source !== undefined && (inputs.has(source) || known.has(source));
      })
    )
      continue;
    let bytes = 0;
    for (const outcome of values) {
      // An alias inherits its producer's bound. An untyped caller can pass
      // arbitrarily large prop values, so a direct prop has no such bound.
      const cost =
        outcome.kind === 'read'
          ? (known.get(bindingAt.get(outcome.source) ?? outcome.source) ?? Infinity)
          : width(outcome.value);
      bytes = Math.max(bytes, cost);
    }
    known.set(binding, bytes);
    chosen.push({ binding, bytes, statement, uses });
  }
  return chosen;
}

/**
 * Each connected group moves together, and only when all external reads are bounded display
 * positions. A capture, type read, condition or other use keeps both producers and consumers in
 * place. Do not enumerate control-flow paths or expand shared definitions at their uses.
 */
function closedGroups(
  candidates: readonly Calculation[],
  { reads }: ComponentBindings,
  roots: ReadonlySet<Node>,
): readonly Calculation[] {
  const consumers = new Map<Identifier, Calculation>();
  const linked = new Map<Calculation, Set<Calculation>>();
  for (const each of candidates) {
    linked.set(each, new Set());
    for (const read of each.uses) consumers.set(read, each);
  }
  const kept = new Set<Calculation>();
  for (const each of candidates) {
    const uses = reads.get(each.binding);
    if (uses === undefined || uses.size === 0) {
      kept.add(each);
      continue;
    }
    for (const read of uses) {
      const next = consumers.get(read);
      if (next) {
        linked.get(next)?.add(each);
        linked.get(each)?.add(next);
      } else if (!Number.isFinite(each.bytes) || !isTextRead(read) || !standsIn(roots, read)) {
        kept.add(each);
      }
    }
  }
  keepTogether(kept, linked);
  return candidates.filter((each) => !kept.has(each));
}

/** If one calculation stays in the client, keep its consumers and dependencies with it. */
function keepTogether(
  kept: Set<Calculation>,
  linked: ReadonlyMap<Calculation, ReadonlySet<Calculation>>,
): void {
  const pending = [...kept];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const neighbors = linked.get(next);
    if (!neighbors) continue;
    for (const item of neighbors) {
      if (kept.has(item)) continue;
      kept.add(item);
      pending.push(item);
    }
  }
}

/** A proposal only. A cut must leave every text read in the view and pass all ordinary gates. */
export function viewDisplay(
  component: Component,
  sides: Sides,
  roots: readonly Node[],
): ViewDisplay | undefined {
  if (!component.render || roots.length === 0 || sides.sites.length > 0 || sides.slots.length > 0)
    return;
  if (
    component.render.unconditional.size === 0 &&
    component.constants.every((node) => component.native.has(node))
  )
    return;
  if (
    !bounded(component) ||
    readsNamedBinding(component.declaration, ['eval', 'arguments', 'part'])
  )
    return;
  const inputs = new Map<Identifier, Input>();
  for (const prop of component.props) {
    const uses = sides.browser.values.get(prop.local.text);
    if (!uses || uses.some((read) => writeOf(read) !== undefined)) continue;
    const input = scalarClientProp(component, prop);
    if (input) inputs.set(prop.local, input);
  }
  const index = bindingsOf(component);
  const chosen = closedGroups(calculations(component, sides, inputs, index), index, new Set(roots));
  if (chosen.length === 0) return;
  return placement(chosen, inputs, index, sides);
}

/** Keep one declaration for every binding and remove only props with no remaining use. */
function placement(
  chosen: readonly Calculation[],
  inputs: ReadonlyMap<Identifier, Input>,
  index: ComponentBindings,
  sides: Sides,
): ViewDisplay {
  const statements = new Set(chosen.map((each) => each.statement));
  const names = new Map<Node, string>();
  const props = new Map<Node, Input>();
  const text = new Map<Identifier, number>();
  for (const [at, { binding, bytes, uses }] of chosen.entries()) {
    const name = `display${String(at)}`;
    names.set(binding, name);
    const reads = index.reads.get(binding);
    if (!reads) continue;
    for (const read of reads) {
      names.set(read, name);
      if (isTextRead(read)) text.set(read, bytes);
    }
    for (const read of uses) {
      const input = inputs.get(index.bindingAt.get(read) ?? read);
      if (input) props.set(read, input);
    }
  }
  const omitted = omittedInputs(inputs, props, sides);
  return { inputs: omitted, names, props, reads: new Set(text.keys()), statements, text };
}

function omittedInputs(
  inputs: ReadonlyMap<Identifier, Input>,
  props: ReadonlyMap<Node, Input>,
  sides: Sides,
): readonly TextProp[] {
  const omitted: TextProp[] = [];
  for (const { name, local } of inputs.values()) {
    if (sides.browser.types.has(local)) continue;
    if (sides.browser.values.get(local)?.every((use) => props.has(use)) === true)
      omitted.push({ name, reads: [], viewOnly: true });
  }
  return omitted;
}
