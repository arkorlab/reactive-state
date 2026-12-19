import {
  isJsxElement,
  isJsxSelfClosingElement,
  type JsxChild,
  type JsxElement,
  type JsxSelfClosingElement,
  type Node,
} from 'typescript/ast';

import { runHolds } from './boundary-legality-reading.ts';
import {
  type BoundaryPlan,
  type BrowserStatement,
  type PublicInput,
  statementNode,
} from './boundary-plan.ts';
import {
  browserStatesOnly,
  buttonInput,
  type ClientSubtree,
  returnedMarkup,
} from './client-subtree.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import { controlledFields } from './controlled-fields.ts';
import { type DirectClientInput, directClientInput } from './direct-state-inputs.ts';
import { editorFields } from './editor-fields.ts';
import type { ClientInput } from './emit-client.ts';
import { handsStatesAlone } from './emit-view.ts';
import { independentControls } from './independent-controls.ts';
import { readsNamedBinding, type TextProp } from './jsx-text-props.ts';
import { projectClientInput } from './project-client-input.ts';
import { readOnlyTail } from './read-only-tail.ts';

/**
 * What the view or the host hands each public unit of a plan the generic planner draws
 * (`plan-boundary-units.ts`): the narrowest input a plan can say, asked of today's narrowing of a
 * client's input of the unit's run, written as the subtree today's view renders a client of
 * (`ClientSubtree`). Of a cut's one unit, in today's order: a button's one scalar, or nothing
 * (`buttonInput`); the props it reads one by one, or nothing (`projectClientInput`); the states map
 * (`handsStatesAlone`, as today's plan of it asks). Of a cut's several units, each one element and
 * none a slot, the scalars each reads, as today hands independent controls theirs
 * (`independentControls`), where today would draw each so: running the statements the planner gives
 * it. Else of each unit: the whole part where it renders a site; nothing where it reads no prop,
 * renders no slot, runs no state the authority evaluates, and its scope is not opaque; the states
 * map where today's view would hand it that alone (`handsStatesAlone`); else the part, but for the
 * props the view alone shows — and, once the plan's private units are drawn, the states map alone
 * where today's view would hand a client of its run so beside a private child, with one beside it
 * or none, and the plan stays legal (`statesAlone`). Of the whole return, the host hands the client
 * what it registers it with where today's would (`directClientInput`) — beside a private child, as
 * today's registers the fields of the component's shape (`besideFields`).
 */

/** The slots the view renders, each by the JSX child it stands at. */
export type ViewSlots = NonNullable<ClientSubtree['slots']>;

/** What a unit of a cut is read with: its run, the statements it runs, what the view renders. */
export interface CutUnit {
  readonly run: readonly JsxChild[];
  readonly statements: readonly BrowserStatement[];
  /** Work beside the representative run, including the other exits. */
  readonly extra: readonly Node[];
  readonly slots: ViewSlots;
  /** The props the view shows as text. */
  readonly textProps: readonly TextProp[];
}

/** What a cut's inputs are asked with: the input its client is emitted with, its dependencies. */
export interface InputReading {
  readonly input: ClientInput;
  readonly graph: ComponentDependencies;
}

/**
 * What the view hands each unit of a cut, in order, and the types the client names in place of the
 * props it hands none of (`RetainedClientProps['typeOnly']`).
 */
export interface CutInputs {
  readonly inputs: readonly PublicInput[];
  readonly typeOnly: BoundaryPlan['lowering']['typeOnly'];
}

/** What the view or the host hands the whole client: the part. */
export const WHOLE_PART: PublicInput = { emptySlots: false, kind: 'part', withoutProps: [] };

/** What the view hands a unit that reads nothing of the part. */
const NOTHING: PublicInput = { kind: 'none' };

/** The names whose read makes a component's scope opaque to a narrowing. */
const OPAQUE = ['arguments', 'eval', 'part'] as const;

/** An element, which today's view may render a client of alone. */
type Element = JsxElement | JsxSelfClosingElement;

/** The one element `run` is; none of a run of another node, or of more. */
function elementOf(run: readonly JsxChild[]): Element | undefined {
  const [only] = run;
  if (only === undefined || run.length !== 1) return undefined;
  return isJsxElement(only) || isJsxSelfClosingElement(only) ? only : undefined;
}

/** The subtree today's view renders a client of, of `unit`'s run, as `clientSubtree` writes it. */
function subtreeOf(unit: Pick<CutUnit, 'run' | 'slots' | 'textProps'>): ClientSubtree {
  const element = elementOf(unit.run);
  const markup: ClientSubtree =
    element === undefined ? { children: unit.run, kind: 'siblings' } : { element, kind: 'element' };
  return {
    ...markup,
    ...(unit.slots.length > 0 && { slots: unit.slots }),
    ...(unit.textProps.length > 0 && { textProps: unit.textProps }),
  };
}

/** The inputs of a cut of one unit, handed `input`, with no type named in place of a prop. */
function alone(input: PublicInput): CutInputs {
  return { inputs: [input], typeOnly: new Map() };
}

/** What `projectClientInput` hands the client of `subtree`; none where it narrows nothing. */
function projected(reading: InputReading, subtree: ClientSubtree): CutInputs | undefined {
  const { component, sides } = reading.input;
  const narrowed = projectClientInput(component, sides, subtree, () => reading.graph);
  if (narrowed?.kind !== 'element' && narrowed?.kind !== 'siblings') return undefined;
  if (narrowed.input === 'none') return alone(NOTHING);
  const { projection } = narrowed;
  if (projection === undefined) return undefined;
  const { retained, states, typeOnly } = projection;
  return { inputs: [{ kind: 'scalars', props: retained, states }], typeOnly };
}

/**
 * What today's narrowing hands the one unit of a cut, asked in today's order (`clientOwner`,
 * `planBoundaries`, `adaptedPlan`); none where it narrows nothing, or the unit renders a slot or a
 * site.
 */
function narrowedAlone(reading: InputReading, unit: CutUnit): CutInputs | undefined {
  const { component, sides } = reading.input;
  if (rendersPart(reading, unit.run)) return undefined;
  const subtree = subtreeOf(unit);
  const button = buttonInput(component, sides, subtree, () => reading.graph);
  if (button === 'none') return alone(NOTHING);
  if (button !== undefined) return alone({ kind: 'scalars', props: [button], states: false });
  const narrowed = projected(reading, subtree);
  if (narrowed !== undefined) return narrowed;
  return narrowsToStates(reading, unit) ? alone({ kind: 'states' }) : undefined;
}

/** The nodes of `statements`, as written: none of `SITES`. */
function nodesOf(statements: readonly BrowserStatement[]): readonly Node[] {
  return statements.flatMap((statement) => statementNode(statement) ?? []);
}

/** Whether `a` and `b` hold the same nodes. */
function sameNodes(a: readonly Node[], b: readonly Node[]): boolean {
  return a.length === b.length && a.every((node) => b.includes(node));
}

/** Whether `run` holds a slot or a site, which the unit renders of the part. */
function rendersPart(reading: InputReading, run: readonly JsxChild[]): boolean {
  const { sides } = reading.input;
  return (
    sides.slots.some((slot) => runHolds(run, slot.unit)) ||
    sides.sites.some((site) => runHolds(run, site.element))
  );
}

/**
 * The scalars today hands each unit of a cut as an independent control (`independentControls`):
 * of units each one element that renders nothing of the part, of a component whose states the
 * browser alone starts (`browserStatesOnly`); none where today would not draw them so, each
 * running the statements the planner gives it.
 */
function controlInputs(reading: InputReading, units: readonly CutUnit[]): CutInputs | undefined {
  const { component, sides } = reading.input;
  const elements = units.flatMap((unit) => elementOf(unit.run) ?? []);
  if (
    elements.length !== units.length ||
    !browserStatesOnly(component, sides) ||
    units.some((unit) => rendersPart(reading, unit.run))
  )
    return undefined;
  const moved = units[0]?.textProps ?? [];
  const controls = independentControls(component, elements, sides.browser, {
    getGraph: () => reading.graph,
    moved: moved.length > 0 ? moved : undefined,
  })?.controls;
  const inputs: PublicInput[] = [];
  for (const [at, unit] of units.entries()) {
    const control = controls?.[at];
    if (control === undefined || control.element !== elements[at]) return undefined;
    if (!sameNodes(control.statements, nodesOf(unit.statements))) return undefined;
    inputs.push({ kind: 'scalars', props: control.props, states: false });
  }
  return { inputs, typeOnly: new Map() };
}

/** The code of `unit`: its run, and the statements it runs. */
function codeOf(unit: CutUnit): readonly Node[] {
  return [...unit.run, ...unit.extra, ...nodesOf(unit.statements)];
}

/** Whether the code of `unit` reads a prop: its run, or a statement it runs, of the browser's. */
function readsProps(reading: InputReading, unit: CutUnit): boolean {
  const { component } = reading.input;
  const props = new Set<Node>(component.props.map((prop) => prop.element));
  return codeOf(unit).some((node) => {
    for (const dependency of reading.graph.dependenciesOf(node, 'browser')) {
      if (props.has(dependency)) return true;
    }
    return false;
  });
}

/**
 * Whether the code of `unit` may observe its scope as a whole: where the component reads
 * `arguments`, `eval` or `part`, or its code reaches what does (`hasOpaqueScope`).
 */
function opaque(reading: InputReading, unit: CutUnit): boolean {
  const { component } = reading.input;
  return (
    readsNamedBinding(component.declaration, OPAQUE) ||
    codeOf(unit).some((node) => reading.graph.hasOpaqueScope(node))
  );
}

/**
 * Whether the view would hand a client of `unit`'s run the states map alone, with no private child
 * beside it (`handsStatesAlone`).
 */
function narrowsToStates(reading: InputReading, unit: CutUnit): boolean {
  const { component, sides } = reading.input;
  return handsStatesAlone(component, sides, subtreeOf(unit), false);
}

/** What the view hands `unit`, of what its code reads, where today's narrowing hands it nothing. */
function inputOf(reading: InputReading, unit: CutUnit): PublicInput {
  const { sides } = reading.input;
  const { run, statements } = unit;
  if (sides.sites.some((site) => runHolds(run, site.element))) return WHOLE_PART;
  const slotted = sides.slots.some((slot) => runHolds(run, slot.unit));
  const props = slotted || readsProps(reading, unit);
  const states = sides.evaluated.some(({ state }) => statements.includes(state));
  if (!props && !states && !opaque(reading, unit)) return NOTHING;
  if (!props && narrowsToStates(reading, unit)) return { kind: 'states' };
  return {
    emptySlots: !slotted && unit.slots.length > 0,
    kind: 'part',
    withoutProps: unit.textProps.filter((prop) => prop.viewOnly).map((prop) => prop.name),
  };
}

/**
 * What the view hands a public unit of a plan, of what the plan hands it (`handed`): the states map
 * alone where it is handed the part, renders nothing of the part, and today's view would hand a
 * client of its run so beside a private child (`handsStatesAlone`) — with one beside it or none, as
 * the plan's checks read the unit's hooks and reads, which today's selection of the child checked;
 * else `handed`.
 */
export function statesAlone(
  reading: InputReading,
  unit: Pick<CutUnit, 'run' | 'slots' | 'textProps'>,
  handed: PublicInput,
): PublicInput {
  const { component, sides } = reading.input;
  if (handed.kind !== 'part' || rendersPart(reading, unit.run)) return handed;
  return handsStatesAlone(component, sides, subtreeOf(unit), true) ? { kind: 'states' } : handed;
}

/** What the view hands each unit of a cut, of `units` in the order written. */
export function cutInputs(reading: InputReading, units: readonly CutUnit[]): CutInputs {
  const [only] = units;
  // The older narrowing proofs only see the representative run and direct text
  // placements. Otherwise compute the inputs of the entire projected body.
  const complete = units.every(
    (unit) => unit.extra.length === 0 && unit.textProps.every((prop) => prop.reads.length > 0),
  );
  if (complete) {
    const narrowed =
      only !== undefined && units.length === 1
        ? narrowedAlone(reading, only)
        : controlInputs(reading, units);
    if (narrowed) return narrowed;
  }
  return { inputs: units.map((unit) => inputOf(reading, unit)), typeOnly: new Map() };
}

/** What the host hands the client of the whole return: its input, and what it registers it with. */
export interface WholeInput {
  readonly input: PublicInput;
  readonly direct: DirectClientInput | undefined;
}

/** What the host hands the client of the whole return that it hands the part. */
export const PART: WholeInput = { direct: undefined, input: WHOLE_PART };

/**
 * What the host hands the client of the whole return, and the narrower input it registers it with
 * where today's would (`directClientInput`), of no shape of its own or of a row's read-only tail
 * (`readOnlyTail`): none where it hands the part.
 */
export function wholeInput(input: ClientInput): WholeInput {
  const { component, sides } = input;
  const root = returnedMarkup(component);
  const tail = root && readOnlyTail(component, sides, root);
  const direct =
    directClientInput(component, sides, undefined) ??
    (tail && directClientInput(component, sides, { kind: 'private', tail }));
  return direct === undefined ? PART : { direct, input: { kind: direct } };
}

/**
 * What the host hands the client of the whole return beside a private child, and the narrower input
 * it registers it with, where today's registers the fields of the component's shape so — controlled
 * fields, or an editor's (`controlledFields`, `editorFields`, `directClientInput`) — of the props
 * the view could show as text (`texts`); none where it would not.
 */
export function besideFields(
  input: ClientInput,
  texts: readonly TextProp[],
): WholeInput | undefined {
  const { component, sides } = input;
  const root = returnedMarkup(component);
  if (root === undefined || !isJsxElement(root)) return undefined;
  const fields =
    controlledFields(root, component, sides) ?? editorFields(root, component, sides, texts);
  const direct = fields && directClientInput(component, sides, fields);
  return direct === undefined ? undefined : { direct, input: { kind: direct } };
}
