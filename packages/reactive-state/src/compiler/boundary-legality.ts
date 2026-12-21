import { admissionViolations, fieldsViolations } from './boundary-legality-admission.ts';
import { inertnessViolations } from './boundary-legality-inert.ts';
import { effectsViolations, subscriptionsViolations } from './boundary-legality-order.ts';
import { positionsViolations } from './boundary-legality-positions.ts';
import { printingViolations } from './boundary-legality-printing.ts';
import {
  type LegalityContext,
  readingOf,
  type PlanReading,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import { registrationViolations } from './boundary-legality-registration.ts';
import { rendersViolations } from './boundary-legality-renders.ts';
import { scopeViolations } from './boundary-legality-scope.ts';
import { treeViolations, unitsViolations } from './boundary-legality-tree.ts';
import { flightViolations, sitesViolations, viewViolations } from './boundary-legality-view.ts';
import type { BoundaryPlan } from './boundary-plan.ts';
import { MAX_REGIONS } from './client-regions.ts';
import { bounded } from './public-boundaries.ts';

/**
 * Whether a plan of a component's client boundary (`boundary-plan.ts`) is legal: general checks of
 * the plan, each of one concern, which every plan today's planners draw passes
 * (`test/compiler-boundary-legality.test.ts`) — what the view holds of its own, where the sites
 * and the slots stand, and Flight's own placement of them (`boundary-legality-view.ts`); the
 * partition of the statements and the tree of the units (`boundary-legality-tree.ts`); what each
 * unit's code reads, in its values and its types (`boundary-legality-scope.ts`); the `useId`
 * positions (`boundary-legality-positions.ts`); the order of the effects and of the authority's
 * states, and the units their columns part (`boundary-legality-order.ts`); the inertness of what a
 * render skips (`boundary-legality-inert.ts`); what a private unit runs that is another at another
 * render (`boundary-legality-renders.ts`); the controlled fields and what the build admits
 * (`boundary-legality-admission.ts`); the input the host registers its entry with
 * (`boundary-legality-registration.ts`); what the printer prints of it
 * (`boundary-legality-printing.ts`); and the bounds today's planners keep. The generic planner
 * chooses no plan they find illegal (`plan-boundary.ts`), so a compile writes none.
 */

export type { LegalityCheck, LegalityContext, Violation } from './boundary-legality-reading.ts';

/**
 * The violations of the bounds: at most `MAX_REGIONS` units, and of a component of more nodes than
 * `bounded` counts, no public cut drawn over its whole tree — a view that resolves the
 * application's own client, which `publicBoundaryPlan` draws alone, and bounds.
 */
function boundsViolations(reading: PlanReading): readonly Violation[] {
  const { context, plan } = reading;
  const found: Violation[] = [];
  if (plan.units.length > MAX_REGIONS) {
    found.push(
      violationOf('bounds', undefined, undefined, `has more units than ${String(MAX_REGIONS)}`),
    );
  }
  if (plan.view?.resolveRegistered === true && !bounded(context.component)) {
    found.push(
      violationOf(
        'bounds',
        undefined,
        context.component.declaration,
        'cuts a tree of more nodes than are bounded',
      ),
    );
  }
  return found;
}

/** The violations of `plan`, read with `context`: none of a legal plan. */
export function checkPlan(plan: BoundaryPlan, context: LegalityContext): readonly Violation[] {
  const units = unitsViolations(plan);
  if (units.length > 0) return units;
  const reading = readingOf(plan, context);
  return [
    ...viewViolations(reading),
    ...treeViolations(reading),
    ...scopeViolations(reading),
    ...positionsViolations(reading),
    ...effectsViolations(reading),
    ...subscriptionsViolations(reading),
    ...inertnessViolations(reading),
    ...rendersViolations(reading),
    ...fieldsViolations(reading),
    ...sitesViolations(reading),
    ...flightViolations(reading),
    ...admissionViolations(reading),
    ...registrationViolations(reading),
    ...printingViolations(reading),
    ...boundsViolations(reading),
  ];
}
