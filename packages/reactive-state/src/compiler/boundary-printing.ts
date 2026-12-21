import type { BoundaryPlan } from './boundary-plan.ts';
import type { CompiledComponent } from './emit-app.ts';
import type { ClientInput } from './emit-client.ts';
import type { BuildFacts } from './plan-boundary.ts';

/**
 * Which plan each component's client (`<id>.client.tsx`) and view (`<id>.view.tsx`) are printed of
 * (`emitClients` of `emit-clients.ts`): every compile's — the generic planner's
 * (`plan-boundary.ts`) where it is no worse than today's and renders as it, else today's — unless a
 * test chooses the plans (`choosePlansWith`). No option of an application's chooses them, and
 * `index.ts` exports none of it: it stays while the suites that compare today's plans with the
 * generic ones read today's.
 */

/**
 * What a component's client and view are printed of: the component as its client is written — of
 * a view's path that holds another file, with no plan of a view (`withoutView`) — the input its
 * client is emitted with, and what the build decides of it, as the generic planner draws its plan
 * of it (`BuildFacts`).
 */
export interface BoundaryToPrint {
  readonly compiled: CompiledComponent;
  readonly input: ClientInput;
  readonly build: BuildFacts;
}

/** The texts of a component's client and of its view: none of a view where none is written. */
export interface PrintedBoundary {
  readonly client: string;
  readonly view: string | undefined;
}

/** A test's choice: the plan to print of `boundary`, which may be today's plan of it (`today`). */
export type PlanChooser = (boundary: BoundaryToPrint, today: BoundaryPlan) => BoundaryPlan;

/** What a test chooses the plans with; none of a compile's own. */
const chosen: { chooser: PlanChooser | undefined } = { chooser: undefined };

/**
 * Has each compile after it print of each component the plan `chooser` answers; with none, the plan
 * every compile chooses again.
 */
export function choosePlansWith(chooser: PlanChooser | undefined): void {
  chosen.chooser = chooser;
}

/** What a test chose the plans with; none where each compile chooses its own. */
export function planChooser(): PlanChooser | undefined {
  return chosen.chooser;
}
