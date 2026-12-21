/** Waits for the next turn of the event loop: past what is queued now, as `setImmediate` does. */
export async function nextTurn(): Promise<void> {
  const scope = globalThis as Partial<Pick<typeof globalThis, 'setImmediate'>>;
  await new Promise<void>((resolve) => {
    if (scope.setImmediate === undefined) {
      setTimeout(resolve, 0);
    } else {
      scope.setImmediate(resolve);
    }
  });
}

/**
 * How a part of the authority that waits sets its timers — the pump of personal views, and the
 * reads of the stores' logs on Node: the runtime's, or a test's.
 */
export interface Timers {
  /** Runs `run` once `ms` have passed; what it answers settles once the work it began is over. */
  readonly set: (run: () => Promise<void>, ms: number) => unknown;
  readonly clear: (handle: unknown) => void;
}

/** The runtime's timers, each run kept by `keep`; unreferenced, where Node has it. */
export function runtimeTimers(keep: (work: Promise<unknown>) => void): Timers {
  return {
    clear: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
    set: (run, ms) => {
      const timer = setTimeout(() => {
        keep(run());
      }, ms);
      (timer as { unref?: () => void }).unref?.();
      return timer;
    },
  };
}
