import { type PlanReading, type Violation, violationOf } from './boundary-legality-reading.ts';
import { unprintedOf } from './print-boundary-handed.ts';

/**
 * The printing of a plan (`boundary-legality.ts`): the printer prints it whole
 * (`print-boundary.ts`) — no unit the view or the host renders is handed more than its input, no
 * private unit what no parameter holds (the part, a value or an input of a state the authority does
 * not evaluate, more than elements beside one made lazily), and each slot the view renders stands
 * at a JSX child of its own (`unprintedOf`). The printer prints every plan the compile writes, so
 * the planner draws none it prints none of.
 */

/** The violations of what the printer prints none of. */
export function printingViolations(reading: PlanReading): readonly Violation[] {
  return unprintedOf(reading.plan, reading.context).map(({ reason, unit }) =>
    violationOf('printing', unit, undefined, reason),
  );
}
