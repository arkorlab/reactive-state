import { reporterOf } from './error-hook.ts';
import { describeThrown, isAuthorityError } from './errors.ts';
import type { Core } from './model.ts';

/**
 * How the faults a shared view's evaluations meet are told — its jobs' (`SharedJobs`), and a
 * shell's behind a request (`ShellViews`): to the host's hook, or the log.
 */

/**
 * Tells of `error`, a fault an evaluation met, in the words of `message`: a refusal to nobody, its
 * log written whether or not there is a hook; a fault the render reported (`told`), the hook's
 * already, not again.
 */
function tell(core: Core, error: unknown, message: string, told: boolean): void {
  const report = isAuthorityError(error) ? reporterOf(undefined) : core.report;
  report(error, { kind: 'shared-view' }, `${message}: ${describeThrown(error)}`, told);
}

/** Tells of a fault an evaluation of a shared view of `route` met, a job's (`tell`). */
export function tellViewFault(core: Core, route: string, error: unknown, told: boolean): void {
  tell(core, error, `A shared view of ${route} failed to render`, told);
}

/**
 * Tells of a fault an evaluation of a shell of `route` met behind a request — a navigation's, a
 * resume's — as `tellViewFault` does of a job's.
 */
export function tellShellFault(core: Core, route: string, error: unknown, told: boolean): void {
  tell(core, error, `A shell of ${route} failed to render`, told);
}

/** Tells of a fault met as a shared view's artifact was made. */
export function tellArtifactFault(core: Core, error: unknown): void {
  const message = `A shared view's artifact failed: ${describeThrown(error)}`;
  core.report(error, { kind: 'shared-view' }, message);
}
