import { closedNonJson } from './closed-json.ts';
import { closedMiddleware } from './closed-middleware.ts';
import { closedIsWrittenAt, closedUnsettled } from './closed-settled.ts';
import { closedSharing } from './closed-sharing.ts';
import { changingAt } from './closed-untracked.ts';
import type { Readings } from './readings.ts';

/**
 * What a compile's loader answers its questions of the application's code by (`Modules.readings`):
 * whether a route's document may be shared (`closedSharing`, `closed-sharing.ts`), what makes a
 * `shared` module answer otherwise and whether an import of one is written (`closed-settled.ts`),
 * what no JSON holds of what a state starts of and a dynamic site's element is given
 * (`closed-json.ts`), what both parts of a route middleware bind that the code may write
 * (`closed-middleware.ts`), and what a node of a component's client boundary reads that nothing tracks
 * (`closed-untracked.ts`, the rule of sharing's own): by the closed rules alone.
 */
const answeringReadings: Readings = {
  boundaries: { untrackedAt: changingAt },
  middleware: closedMiddleware,
  shared: { isWrittenAt: closedIsWrittenAt, unsettledIn: closedUnsettled },
  sharing: closedSharing,
  states: { nonJsonIn: closedNonJson },
};

/** What answers a compile's questions where its caller names nothing (`Modules`): `answeringReadings`. */
export function defaultReadings(): Readings {
  return answeringReadings;
}
