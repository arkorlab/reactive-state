import { isIdentifier, type Node } from 'typescript/ast';

import type { Component } from './analyze.ts';
import { ComponentDependencies, type ValueInputs } from './component-dependencies.ts';
import { type Evidence, hookArguments } from './hook-arguments.ts';
import { blockNodes, successors } from './render-flow.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';
import { framedChecked, primitiveType } from './type-checker.ts';
import type { Writes } from './updaters.ts';

/**
 * Values supplied to the client before its render begins. A field and its writer are
 * distinct capabilities. A custom hook can return the writer inside a callback.
 */
function inputsOf(component: Component, sides: Sides, evidence: Evidence): ValueInputs {
  const supplied = new Set<Node>(component.props.map((prop) => prop.local));
  for (const entry of sides.evaluated) {
    const { state } = entry;
    // A hook can return multiple views of one subscription. Identify the
    // supplied value by the actual argument of this call, not the result names.
    if (state.kind !== 'state') {
      supplied.add(entry.input);
      continue;
    }
    supplied.add(state.value);
    if (state.setter && canBindField(entry)) supplied.add(state.setter);
  }
  if (component.states.every((state) => state.kind === 'state')) return { supplied };
  return {
    supplied,
    sources: (name, read) => hookArguments(name, component.names, evidence, read),
  };
}

type Input = Node | string;
type Single = (input: Input) => boolean;

/** A delivered scalar or one registered capability is indivisible. A container
 * can carry several independent values, even when each use selects a scalar.
 * Ask about the supplied binding, before any client projection or refinement. */
function indivisible(sides: Sides): Single {
  const known = new Map<Node, boolean>();
  for (const entry of sides.evaluated) {
    // The root's initial-value guard checks the seed before delivery.
    // The type of a later browser edit can be wider than that seed.
    if (entry.kind === 'initial') {
      known.set(entry.state.value, true);
      continue;
    }
    if (!canBindField(entry)) continue;
    const { state } = entry;
    // A persistent hook parameter binds FieldRef<T> and delivers its scalar T.
    // For direct states the binding already has the type of the delivered value.
    if (state.kind === 'hook') known.set(entry.input, true);
    else if (state.setter) known.set(state.setter, true);
  }
  return (source) => {
    if (typeof source === 'string') return true;
    const answer = known.get(source);
    if (answer !== undefined) return answer;
    const checked = framedChecked(source);
    const scalar =
      checked !== undefined && primitiveType(checked.checker.getTypeAtLocation(checked.node));
    known.set(source, scalar);
    return scalar;
  };
}

/** The same field binding can grant several independent transitions. Compare the
 * registered identities supplied by the writer analysis, including indirect uses. */
function accessed(
  dependencies: ReadonlySet<Node>,
  inputs: ValueInputs,
  writes: Writes,
): Set<Input> {
  const found = new Set<Input>();
  for (const source of inputs.supplied) if (dependencies.has(source)) found.add(source);
  for (const [read, ids] of writes.operations) {
    if (dependencies.has(read)) for (const id of ids) found.add(id);
  }
  return found;
}

function describe(input: Input): string {
  if (typeof input === 'string') return 'a registered update';
  return isIdentifier(input) ? `\`${input.text}\`` : 'a state value';
}

interface Reach {
  readonly possible: Set<Input>;
  /** One proof per input. Scalars can be matched by identity anywhere. For
   * containers only the same block proves both arms use the same projection. */
  readonly common: Map<Input, Input | readonly Node[]>;
}

function reachOf(
  region: readonly Node[],
  possible: Set<Input>,
  selected: ReadonlySet<Input>,
  single: Single,
): Reach {
  const common: Reach['common'] = new Map();
  for (const input of selected) common.set(input, single(input) ? input : region);
  return { possible, common };
}

function shared(input: Input, after: readonly Reach[]): boolean {
  const first = after[0]?.common.get(input);
  return first !== undefined && after.every((arm) => arm.common.get(input) === first);
}

function gated(
  decision: ReadonlySet<Input>,
  after: readonly Reach[],
  single: Single,
): string | undefined {
  if (decision.size === 0) return undefined;
  // Even a value used only to decide the branch must be sent. A single
  // source can control its own display, including through derived values.
  if (decision.size > 1) return 'multiple independent inputs to the same decision';
  for (const input of decision)
    if (!single(input)) return `separate values within ${describe(input)}`;
  for (const arm of after) {
    for (const input of arm.possible) {
      if (decision.has(input) || shared(input, after)) continue;
      return describe(input);
    }
  }
  return undefined;
}

/** At a fork, any path can require a delivered value. Only explicit
 * dependencies present along every continuation are shared. */
function merge(here: Reach, after: readonly Reach[]): void {
  // Preserve an earlier read in this block. A later shared use of a container
  // does not account for a different projection on the way to the join.
  const [first] = after;
  if (!first) return;
  for (const [input, proof] of first.common) {
    if (proof !== input && here.possible.has(input)) continue;
    if (shared(input, after)) here.common.set(input, proof);
  }
  for (const arm of after) for (const input of arm.possible) here.possible.add(input);
}

/**
 * A client branch cannot authorize publication. If a delivered input controls whether
 * another input or writer is used, ask the author to separate access from presentation.
 * Fold the graph backwards, so a common continuation contributes to both successors.
 * This precedes placement and runs for both builds. No branch runs on the server twice.
 */
export function checkRenderInputs(component: Component, sides: Sides, writes: Writes): void {
  const flow = component.render;
  if (!flow || flow.controls.length === 0) return;
  const inputs = inputsOf(component, sides, 'possible');
  if (inputs.supplied.size === 0) return;
  const selected = inputs.sources ? inputsOf(component, sides, 'selected') : undefined;
  const graph = new ComponentDependencies(component, sides, writes);
  const uses = (region: Node | readonly Node[], sources: ValueInputs) =>
    accessed(graph.valueDependenciesOf(region, sources), sources, writes);
  // Local decisions need no evidence about the shape of delivered values.
  const local = flow.blocks.every(({ end }) => {
    if (end.kind !== 'branch') return true;
    return uses(end.test, inputs).size === 0;
  });
  if (local) return;
  const single = indivisible(sides);
  const reached: Reach[] = [];
  for (const block of flow.blocks) {
    const { end } = block;
    const region = blockNodes(block);
    const possible = uses(region, inputs);
    const explicit = selected ? uses(region, selected) : possible;
    const here = reachOf(region, possible, explicit, single);
    const after = successors(end).map(
      (id) => reached[id] ?? { possible: new Set<Input>(), common: new Map() },
    );
    if (end.kind === 'branch') {
      const decision = block.code.length === 0 ? possible : uses(end.test, inputs);
      const input = gated(decision, after, single);
      if (input !== undefined)
        component.fail(
          `This client branch cannot protect ${input}. The browser receives its inputs before rendering. Check access before the first client hook, or pass only authorized data to a client component.`,
          end.test,
        );
    }
    merge(here, after);
    reached.push(here);
  }
}
