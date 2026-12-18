import {
  claimed,
  controlledFieldsUnits,
  type Draft,
  disclosureUnits,
  editorFieldsUnits,
  fieldFormUnits,
  filterUnits,
  headingUnits,
  tailUnits,
} from './boundary-plan-children.ts';
import {
  type BoundaryPlan,
  type BrowserStatement,
  browserStatements,
  type PublicInput,
  type Unit,
} from './boundary-plan.ts';
import type { ClientRegion } from './client-regions.ts';
import type { ClientSubtree, IndependentControls, PrivateClient } from './client-subtree.ts';
import type { CompiledComponent } from './emit-app.ts';
import { type ClientInput, declaredControls, projectedImports } from './emit-client.ts';
import { writtenFieldForm } from './emit-publication-fields.ts';
import { handsStatesAlone } from './emit-view.ts';
import { nativeLocalStates } from './native-local-states.ts';

/**
 * Today's plans of a component's client boundary — what the planners of each shape make of it
 * (`planBoundaries`) — written as one plan (`boundary-plan.ts`), which the printer of every plan
 * prints (`print-boundary.ts`), and beside which the generic planner's is chosen (`genericChoice`):
 * a component as the compile made it (`CompiledComponent`), as its client is written — of a view's
 * path that holds another file, the caller hands it with no plan of a view (`withoutView`) — with
 * what those planners leave to its client's emission, asked of the input its client is emitted with
 * (`ClientInput`): the narrower input of a view's client (`handsStatesAlone`), the states it
 * declares with React's own `useState` (`nativeLocalStates`), whether it writes a field form, and
 * the names it declares and exports its units by. Each variant of today is written: the whole
 * client, a subtree the view renders a client of, the regions inside the client, the independent
 * controls, and the private children of `boundary-plan-children.ts`.
 */

/** Each variant of today's plans. */
export type PlanVariant =
  | 'controlled fields'
  | 'direct input'
  | 'disclosure'
  | 'editor fields'
  | 'field form'
  | 'filtered list'
  | 'heading'
  | 'independent controls'
  | 'private heading'
  | 'private tail'
  | 'public plan'
  | 'regions'
  | 'subtree'
  | 'subtree and regions'
  | 'whole client';

/** A component's plan of today, written as one plan, and the variant of today's it is. */
export interface AdaptedPlan {
  readonly variant: PlanVariant;
  readonly plan: BoundaryPlan;
}

/** What the view or the host hands the whole client: the part. */
const WHOLE_PART: PublicInput = { emptySlots: false, kind: 'part', withoutProps: [] };

/** The variant of a subtree the view renders a client of. */
function subtreeVariant(
  subtree: ClientSubtree,
  regions: CompiledComponent['regions'],
): PlanVariant {
  if (subtree.disclosure !== undefined) return 'disclosure';
  if (subtree.heading !== undefined) return 'heading';
  if (subtree.filteredList !== undefined) return 'filtered list';
  if (subtree.fieldForm !== undefined) return 'field form';
  return regions === undefined ? 'subtree' : 'subtree and regions';
}

/** The variant of `compiled`'s plan. */
function planVariant(compiled: CompiledComponent): PlanVariant {
  const { directInput, regions, resolveClient, subtree } = compiled;
  if (subtree === undefined) {
    if (directInput !== undefined) return 'direct input';
    return regions === undefined ? 'whole client' : 'regions';
  }
  if (subtree.kind === 'private') {
    return subtree.heading === undefined ? 'private tail' : 'private heading';
  }
  if (subtree.kind === 'fields') return 'saved' in subtree ? 'controlled fields' : 'editor fields';
  if (resolveClient === true) return 'public plan';
  if (subtree.kind === 'independent') return 'independent controls';
  return subtreeVariant(subtree, regions);
}

/**
 * Whether the view hands the client of `subtree` the states map alone, though its plan names no
 * input (`handsStatesAlone`).
 */
function narrowsToStates({ component, sides }: CompiledComponent, subtree: ClientSubtree) {
  // Each private child was selected after checking the hooks and state reads of its owner.
  const hasPrivateChild =
    subtree.disclosure !== undefined ||
    subtree.heading !== undefined ||
    subtree.filteredList !== undefined;
  return handsStatesAlone(component, sides, subtree, hasPrivateChild);
}

/** What the view hands the client of `subtree`. */
function publicInput(compiled: CompiledComponent, subtree: ClientSubtree): PublicInput {
  const { projection } = subtree;
  if (projection !== undefined) {
    return { kind: 'scalars', props: projection.retained, states: projection.states };
  }
  const input = narrowsToStates(compiled, subtree) ? 'states' : subtree.input;
  if (typeof input === 'object') return { kind: 'scalars', props: [input], states: false };
  if (input !== undefined) return { kind: input };
  const moved = subtree.textProps?.filter((prop) => prop.viewOnly) ?? [];
  return {
    emptySlots: (subtree.slots?.length ?? 0) > 0,
    kind: 'part',
    withoutProps: moved.map((prop) => prop.name),
  };
}

/** The subtree the view renders a client of; none where the host renders the client itself. */
function viewSubtree({ subtree }: CompiledComponent): ClientSubtree | undefined {
  return subtree?.kind === 'element' || subtree?.kind === 'siblings' ? subtree : undefined;
}

/** The subtree or the private child the client's owner writes: none of fields or of controls. */
function ownerSubtree({ subtree }: CompiledComponent): ClientSubtree | PrivateClient | undefined {
  return subtree?.kind === 'fields' || subtree?.kind === 'independent' ? undefined : subtree;
}

/** The unit the view or the host renders: of a subtree, its JSX; else the whole return. */
function rootUnit(compiled: CompiledComponent): Unit {
  const { component, directInput } = compiled;
  const unit = { elements: [], fragments: [], id: 0, name: component.name, parent: undefined };
  const subtree = viewSubtree(compiled);
  if (subtree === undefined) {
    const input: PublicInput = directInput === undefined ? WHOLE_PART : { kind: directInput };
    return { ...unit, at: 'return', exported: { input, names: ['default'], padding: 0 } };
  }
  return {
    ...unit,
    at: subtree.kind === 'element' ? [subtree.element] : subtree.children,
    exported: {
      input: publicInput(compiled, subtree),
      names: ['default'],
      padding: subtree.emptySiblings ?? 0,
    },
  };
}

/** A region inside the client, the unit `id`, which the first unit renders. */
function regionUnit(region: ClientRegion, id: number): Unit {
  const { fixed } = region;
  return {
    at: region.children,
    elements:
      fixed === undefined
        ? []
        : [{ lazy: undefined, local: fixed.local, prop: 'children', run: [fixed.node] }],
    exported: undefined,
    fragments: [],
    id,
    name: region.name,
    parent: 0,
  };
}

/**
 * The regions inside the client, each a unit of the statements it names — today's regions name
 * them by their positions, which are read here.
 */
function regionUnits(draft: Draft, regions: readonly ClientRegion[]): void {
  for (const region of regions) {
    const id = draft.units.length;
    draft.units.push(regionUnit(region, id));
    claimed(draft, id, (node) => region.statements.has(node.pos));
  }
}

/** A plan of `units`, each browser statement run in the first. */
function draftOf(compiled: CompiledComponent, units: Unit[]): Draft {
  const { component, sides } = compiled;
  const owner = new Map<BrowserStatement, number>(
    browserStatements(component, sides).map((statement) => [statement, 0]),
  );
  return { component, owner, resolver: new Map(), sides, units };
}

/** The controls the view renders independently, each its own unit and the statements it runs. */
function controlsDraft(compiled: CompiledComponent, subtree: IndependentControls): Draft {
  const controls = declaredControls(compiled, subtree);
  const units = controls.map((control, id): Unit => {
    const exported = {
      input: { kind: 'scalars', props: control.props, states: false } as const,
      names: control.exports,
      padding: 0,
    };
    const at = [control.element];
    return {
      at,
      elements: [],
      exported,
      fragments: [],
      id,
      name: control.local,
      parent: undefined,
    };
  });
  const draft = draftOf(compiled, units);
  for (const [id, control] of controls.entries()) {
    claimed(draft, id, (node) => control.statements.includes(node));
  }
  return draft;
}

/**
 * The private children of `compiled`'s client, the first its plan holds of these: its fields, a
 * field form, a heading, a row's tail, a filtered list, the regions inside it, or a disclosure.
 */
function childrenOf(draft: Draft, compiled: CompiledComponent, input: ClientInput): void {
  const { regions, subtree } = compiled;
  if (subtree?.kind === 'fields') {
    if ('saved' in subtree) controlledFieldsUnits(draft, subtree);
    else editorFieldsUnits(draft, subtree);
    return;
  }
  const form = writtenFieldForm(input, viewSubtree(compiled));
  const owner = ownerSubtree(compiled);
  const siblings = owner?.kind === 'siblings' ? owner : undefined;
  if (form !== undefined) fieldFormUnits(draft, form.children, form);
  else if (owner?.heading !== undefined) headingUnits(draft, owner.heading);
  else if (owner?.kind === 'private') tailUnits(draft, owner.tail);
  else if (siblings?.filteredList !== undefined) {
    filterUnits(draft, siblings.children, siblings.filteredList);
  } else if (regions !== undefined) regionUnits(draft, regions);
  else if (siblings?.disclosure !== undefined) {
    disclosureUnits(draft, siblings.children, siblings.disclosure);
  }
}

/** The unit the view or the host renders, and the private children of its client. */
function ownerDraft(compiled: CompiledComponent, input: ClientInput): Draft {
  const draft = draftOf(compiled, [rootUnit(compiled)]);
  childrenOf(draft, compiled, input);
  return draft;
}

/**
 * What the client writes otherwise than the component wrote it: no state lowered of controls the
 * view renders apart, or beside the regions inside the client.
 */
function loweringOf(compiled: CompiledComponent, input: ClientInput): BoundaryPlan['lowering'] {
  const { regions, subtree } = compiled;
  const view = viewSubtree(compiled);
  const typeOnly = view?.projection?.typeOnly ?? new Map();
  if (regions !== undefined || subtree?.kind === 'independent') return { native: [], typeOnly };
  const fields = subtree?.kind === 'fields' ? subtree : undefined;
  const native = nativeLocalStates(
    input,
    ownerSubtree(compiled),
    fields,
    projectedImports(input).names,
  );
  return { native: native?.states ?? [], typeOnly };
}

/** What the view renders of its own; none where the host renders the client itself. */
function viewPartOf(compiled: CompiledComponent): BoundaryPlan['view'] {
  const resolveRegistered = compiled.resolveClient === true;
  if (compiled.subtree?.kind === 'independent') return { resolveRegistered, textProps: [] };
  const view = viewSubtree(compiled);
  return view && { resolveRegistered, textProps: view.textProps ?? [] };
}

/** `compiled`'s plan of today, written as one plan, of the input its client is emitted with. */
export function adaptedPlan(compiled: CompiledComponent, input: ClientInput): AdaptedPlan {
  const { directInput, subtree } = compiled;
  const draft =
    subtree?.kind === 'independent'
      ? controlsDraft(compiled, subtree)
      : ownerDraft(compiled, input);
  return {
    plan: {
      direct: directInput,
      lowering: loweringOf(compiled, input),
      owner: draft.owner,
      resolver: draft.resolver,
      units: draft.units,
      view: viewPartOf(compiled),
    },
    variant: planVariant(compiled),
  };
}
