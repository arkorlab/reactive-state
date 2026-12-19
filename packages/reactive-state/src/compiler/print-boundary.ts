import {
  type BoundaryPlan,
  browserStatements,
  type Unit,
  unitIndex,
  unitOf,
} from './boundary-plan.ts';
import type { PrintedBoundary } from './boundary-printing.ts';
import { clientIndent, exportStatement } from './client-lines.ts';
import { slotChild } from './client-subtree.ts';
import {
  type ClientInput,
  clientHead,
  clientPropsType,
  clientRewrite,
  importsOf,
  runtimeNames,
} from './emit-client.ts';
import { memoImport } from './emit-publication-fields.ts';
import { viewModule, type ViewNames, type ViewText } from './emit-view.ts';
import { fileLines } from './file-parts.ts';
import { loweredName } from './native-local-states.ts';
import { type Holder, holderOf, unprintedOf } from './print-boundary-handed.ts';
import {
  defaultAlone,
  type Printing,
  publicShape,
  readsSlots,
  unitLines,
  unitProps,
  type ViewSlot,
} from './print-boundary-units.ts';
import { printView } from './print-boundary-view.ts';

/**
 * The one printer of a component's client boundary, of a plan of it (`boundary-plan.ts`) whatever
 * planner drew it: the client's module (`<id>.client.tsx`), a function component of each unit, and
 * the view where the plan has one (`emit-client.ts`, `emit-client-jsx.ts`,
 * `emit-client-parameters.ts`, `emit-view.ts`, `emit-publication-fields.ts`). Of what a plan may
 * hand a unit (`handedTo`), it prints all but two: the part, handed a private unit, and a value or
 * an input of a state the authority does not evaluate, which no type names; and of a unit that
 * takes an element its parent makes lazily, it prints no more than elements, or than the states map
 * beside elements made lazily (`unprintedOf`). A plan of what it does not print is no legal plan
 * (`boundary-legality-printing.ts`), which the generic planner never chooses; and no plan of
 * today's planners holds any (`boundary-plan-adapters.ts`). A compile prints with it each client
 * and view it writes (`emit-clients.ts`).
 */

/** What each private unit of `printing`'s plan is handed, as its parameter holds it (`holderOf`). */
function holdersOf(printing: Printing): ReadonlyMap<Unit, Holder> {
  const holders = new Map<Unit, Holder>();
  for (const unit of printing.plan.units) {
    const holder = unit.exported === undefined ? holderOf(printing, unit) : undefined;
    if (holder !== undefined) holders.set(unit, holder);
  }
  return holders;
}

/** The slots `printing`'s view renders: those of no unit's code, each at its JSX child. */
function viewSlotsOf(plan: BoundaryPlan, input: ClientInput): readonly ViewSlot[] {
  const index = unitIndex(plan);
  return input.sides.slots.flatMap((slot) => {
    const child = slotChild(slot);
    const own = unitOf(plan, index, slot.unit, input.component) !== undefined;
    return own || child === undefined ? [] : [{ child, name: slot.name }];
  });
}

/** Whether `unit`'s signature names the part's type, or the type of its states map. */
function namesPartType(printing: Printing, unit: Unit): boolean {
  const input = unit.exported?.input;
  if (input === undefined) return heldOf(printing, unit, 'states');
  return input.kind === 'scalars' ? input.states : input.kind !== 'none';
}

/** Whether `unit`'s parameter holds a member of `kind`. */
function heldOf(printing: Printing, unit: Unit, kind: 'input' | 'states'): boolean {
  return printing.holders.get(unit)?.members.some(({ handed }) => handed.kind === kind) === true;
}

/** The imports of React's `useMemo` of `plan`'s lazy element props, each name once. */
function memoImports(plan: BoundaryPlan): readonly string[] {
  const lazy = plan.units.flatMap(({ elements }) => elements.flatMap((prop) => prop.lazy ?? []));
  const names = lazy.map(({ memo }) => memo);
  return [...new Set(names)].map((name) => memoImport(name));
}

/** The imports of the client's module: the framework's, React's, and the component's. */
function headOf(printing: Printing): readonly string[] {
  const { input, plan } = printing;
  const { component, sides } = input;
  const native = plan.lowering.native;
  const propTypes = new Set<string>();
  for (const unit of plan.units) {
    const { exported } = unit;
    if (exported === undefined || publicShape(printing, exported.input).projection !== undefined)
      continue;
    const read = unitProps(printing, unit, exported.input).map((prop) => prop.name);
    for (const name of clientPropsType(component, read).names) propTypes.add(name);
  }
  const runtime = runtimeNames(
    sides,
    plan.units.some((unit) => namesPartType(printing, unit)),
    {
      hasChildInputs: plan.units.some((unit) => heldOf(printing, unit, 'input')),
      readsSlots: readsSlots(printing),
      usesReactiveState: component.states.some(
        (state) => state.kind === 'state' && state.api === 'reactive' && !native.includes(state),
      ),
    },
  );
  const declarations = sides.file?.client(propTypes);
  if (declarations) for (const type of declarations.imports.types) propTypes.add(type);
  return [
    ...clientHead(input, {
      components: importsOf(input, propTypes),
      native: native.length > 0 ? loweredName(component) : undefined,
      others: memoImports(plan),
      runtime,
    }),
    ...fileLines(declarations),
  ];
}

/** The client's module of `printing`'s plan. */
function printClient(printing: Printing): string {
  const { units } = printing.plan;
  const named = units.flatMap(({ exported, name }) => {
    return exported === undefined || defaultAlone(exported.names)
      ? []
      : [{ exports: exported.names, local: name }];
  });
  return [
    ...headOf(printing),
    ...units.flatMap((unit) => unitLines(printing, unit)),
    ...(named.length > 0 ? [exportStatement(named), ''] : []),
  ].join('\n');
}

/**
 * The client and the view of `plan`, of the input its client is emitted with (`ClientInput`): none
 * of a component of no return, or where the plan holds what this printer prints none of
 * (`unprintedOf`), which no legal plan holds.
 */
export function printBoundary(plan: BoundaryPlan, input: ClientInput): PrintedBoundary | undefined {
  const parts = printBoundaryParts(plan, input, { local: (name) => name, builtin: (name) => name });
  if (parts === undefined) return undefined;
  return { client: parts.client, view: parts.view && viewModule(input, parts.view) };
}

/** Print the client once and leave the placement of its view to the build. */
export function printBoundaryParts(
  plan: BoundaryPlan,
  input: ClientInput,
  names: ViewNames,
): { readonly client: string; readonly view: ViewText | undefined } | undefined {
  const { component, sides } = input;
  const returned = component.render?.exits[0];
  if (returned === undefined || unprintedOf(plan, input).length > 0) return undefined;
  const lowered = loweredName(component);
  const native =
    lowered !== undefined && plan.lowering.native.length > 0
      ? { name: lowered, states: plan.lowering.native }
      : undefined;
  const reading = {
    holders: new Map<Unit, Holder>(),
    indent: clientIndent(component, returned),
    input,
    plan,
    returned,
    rewrite: clientRewrite(input, plan.lowering.typeOnly, native),
    statements: browserStatements(component, sides),
    viewSlots: viewSlotsOf(plan, input),
  };
  const printing: Printing = { ...reading, holders: holdersOf(reading) };
  return {
    client: printClient(printing),
    view: plan.view && printView(printing, plan.view, names),
  };
}
