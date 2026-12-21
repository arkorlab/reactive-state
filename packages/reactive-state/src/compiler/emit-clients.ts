import path from 'node:path';

import type { Node } from 'typescript/ast';

import type { Component } from './analyze.ts';
import { adaptedPlan } from './boundary-plan-adapters.ts';
import type { BoundaryPlan } from './boundary-plan.ts';
import { type BoundaryToPrint, planChooser, type PrintedBoundary } from './boundary-printing.ts';
import type { DatabaseExport } from './database-handle.ts';
import type { DirectClientInput } from './direct-state-inputs.ts';
import type { ClientRegistrations, CompiledComponent } from './emit-app.ts';
import type { ClientInput } from './emit-client.ts';
import { viewOccupied, withoutView } from './emit-view.ts';
import { type BuildFacts, genericChoice } from './plan-boundary.ts';
import { printBoundary } from './print-boundary.ts';

/**
 * What a compile writes of each component's client boundary: the plan the generic planner chooses
 * of it (`plan-boundary.ts`), of what the build decides of it, as the printer of every plan prints
 * it (`print-boundary.ts`) — its client (`<id>.client.tsx`), and its view where
 * the plan has one. It chooses of its plans that fall below today's plan, written as one
 * (`boundary-plan-adapters.ts`), neither in Flight nor in any measure, and render as it
 * (`genericChoice`); of no such plan, the compile prints today's, as today's planners draw it (the
 * switch falls below today's shape nowhere). And what the
 * host registers of each: its view, where it has one, in place of its client, and the narrower
 * input it registers its client with. A test may choose the plans (`boundary-printing.ts`), as the
 * suites that compare the two choose today's.
 */

/** What the build decides of every component's boundary, beside its own code (`BuildFacts`). */
export interface BoundaryBuild {
  readonly database: DatabaseExport | undefined;
  readonly reactJsx: boolean;
  /** Whether the build proved the runtime a moved state renders with (`regionRuntimeFor`). */
  readonly regionRuntime: (component: Component) => boolean;
  /** What a node reads that nothing tracks (`Readings.boundaries`). */
  readonly untracked: (node: Node) => string | undefined;
  /** Whether the application holds each component's view's path, by its stem (`ClientPlan.views`). */
  readonly views: Readonly<Record<string, boolean>>;
}

/** Where a build writes its clients, and of what. */
export interface ClientOutputs {
  readonly packageReact: (file: string, projectedHook?: string) => boolean;
  /** The same build's draft outputs. Client and view modules do not embed the build ID. */
  readonly previous: ReadonlyMap<string, string> | undefined;
  readonly projectedHooks?: ClientInput['projectedHooks'];
  readonly outDir: string;
  readonly occupied: ReadonlySet<string>;
  readonly outputOf: (file: string) => ClientInput['outputOf'];
  readonly put: (file: string, text: string) => void;
  /** The suffix of the output each client imports its component's `States` from, where not its program's. */
  readonly statesModule?: string | undefined;
  /** The framework's browser half each client and view imports, where not `REACT` (`ClientInput`). */
  readonly runtimeModule?: string | undefined;
  readonly build: BoundaryBuild;
}

/**
 * The plan printed of each component: a build is written twice — a draft, whose digest makes its
 * id, then its outputs — and each is chosen once of both.
 */
const PRINTED = new WeakMap<CompiledComponent, BoundaryPlan>();

/** The input `compiled`'s client, written at `file`, is emitted with. */
function inputOf(compiled: CompiledComponent, file: string, outputs: ClientOutputs): ClientInput {
  const { component, sides, writes } = compiled;
  return {
    component,
    outputOf: outputs.outputOf(file),
    packageReact: (hook?: string) => outputs.packageReact(file, hook),
    projectedHooks: outputs.projectedHooks,
    runtimeModule: outputs.runtimeModule,
    sides,
    statesModule: outputs.statesModule,
    writes,
  };
}

/**
 * The plan the compile prints of `boundary`: the generic one of those that fall below today's on no
 * count (`genericChoice`), else today's; or the one a test chooses.
 */
function planOf(boundary: BoundaryToPrint): BoundaryPlan {
  const { build, compiled, input } = boundary;
  const { plan: today } = adaptedPlan(compiled, input);
  const chooser = planChooser();
  return chooser === undefined
    ? (genericChoice(input, build, today) ?? today)
    : chooser(boundary, today);
}

/** A chosen plan and the paths reserved for the boundary. */
interface PlannedClient {
  readonly plan: BoundaryPlan;
  readonly input: ClientInput;
  readonly files: { readonly client: string; readonly view: string };
}

/** Writes the client and the view `plan` draws, each the same build's draft where there is one. */
function write({ plan, input, files }: PlannedClient, outputs: ClientOutputs): void {
  const { id } = input.component;
  let printed: PrintedBoundary | undefined;
  const print = (): PrintedBoundary => {
    printed ??= printBoundary(plan, input);
    if (printed === undefined) throw new Error(`The printer printed none of ${id}'s plan.`);
    return printed;
  };
  if (plan.view !== undefined) {
    const view = outputs.previous?.get(files.view) ?? print().view;
    if (view === undefined) throw new Error(`The printer printed no view of ${id}'s plan.`);
    outputs.put(files.view, view);
  }
  outputs.put(files.client, outputs.previous?.get(files.client) ?? print().client);
}

/** Both builds choose exactly the same plans, including the check of the reserved view path. */
export function* clientPlans(
  components: readonly CompiledComponent[],
  outputs: ClientOutputs,
): Generator<PlannedClient> {
  const { build, occupied, outDir } = outputs;
  for (const compiled of components) {
    const { component } = compiled;
    if (component.render === undefined) continue;
    const base = path.join(outDir, component.id);
    const files = { client: `${base}.client.tsx`, view: `${base}.view.tsx` };
    const input = inputOf(compiled, files.client, outputs);
    const taken = viewOccupied(`${base}.view`, occupied);
    const facts: BuildFacts = {
      database: build.database,
      reactJsx: build.reactJsx,
      regionRuntime: build.regionRuntime(component),
      untracked: build.untracked,
      writesView: !taken && build.views[`${component.id}.view`] !== true,
    };
    const written = taken ? withoutView(compiled) : compiled;
    const plan = PRINTED.get(compiled) ?? planOf({ build: facts, compiled: written, input });
    PRINTED.set(compiled, plan);
    yield { plan, input, files };
  }
}

/** Writes the authority's clients and view modules, and answers what the host registers. */
export function emitClients(
  components: readonly CompiledComponent[],
  outputs: ClientOutputs,
): ClientRegistrations {
  const views = new Set<string>();
  const directInputs = new Map<string, DirectClientInput>();
  for (const client of clientPlans(components, outputs)) {
    const {
      plan,
      input: { component },
    } = client;
    write(client, outputs);
    if (plan.view !== undefined) views.add(component.id);
    if (plan.direct !== undefined) directInputs.set(component.id, plan.direct);
  }
  return { directInputs, views };
}
