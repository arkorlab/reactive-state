import { describeThrown } from './errors.ts';
import { type ExternalTailOptions, ExternalTail, READ_WAIT_MS } from './external-tail.ts';
import { logPlacesOf } from './log-places.ts';
import type { Memo } from './memo.ts';
import type { ExternalHost } from './model.ts';
import type { SharedChildren } from './shared-children.ts';
import type { SharedViews } from './shared-views.ts';

/** The external tail and the renderings whose retained reads keep it running. */
interface ExternalEngineOptions extends ExternalTailOptions {
  readonly memo: Memo;
  readonly children: SharedChildren;
  readonly shared: SharedViews;
  readonly host: ExternalHost | undefined;
  /**
   * Whether a personal view that read a table through a store was used lately
   * (`PersonalViews.warm`), which keeps the logs read as a live rendering of the memo's does.
   */
  readonly warm: () => boolean;
}

/** How long an operation's answer waits for the stores' logs, which its writes may be in. */
const AFTER_OPERATION = { readMs: READ_WAIT_MS } as const;

/**
 * Reads the stores' logs once an operation has run, whether it succeeded or not — the
 * application's own SQL may have written a followed table either way — for the page its answer
 * renders again to show those writes: within `AFTER_OPERATION.readMs`, after which the answer goes
 * and the read goes on. A read that fails is logged, and the next interval reads again.
 */
export async function readAfterOperation(tail: ExternalTail): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = (async () => {
    try {
      await tail.read();
    } catch (error) {
      tail.fault(
        error,
        `An external store's change log could not be read after an operation: ${describeThrown(error)}`,
        true,
      );
    }
  })();
  const waited = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, AFTER_OPERATION.readMs);
  });
  try {
    await Promise.race([read, waited]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What ends an operation's call: the stores' logs read where it may have written them, and then
 * `flush`, which tells the application of its faults — after the wait, whatever came of it.
 */
export async function afterOperation(
  tail: ExternalTail,
  read: boolean,
  flush?: () => void,
): Promise<void> {
  try {
    if (read) await readAfterOperation(tail);
  } finally {
    flush?.();
  }
}

/**
 * Following for an engine: memoized renders expire, shared routes retain their own lifetime, a
 * personal view used lately keeps the logs read as a live memoized render does, and kept shared
 * children alone keep no log followed. Once nothing refers to them, nothing of theirs keeps a
 * store's log followed, and each shared child that read an external table is dirty: the next root
 * that renders it reads the store again before any rendering of it is reused. A kept view of a user
 * seen within the day keeps the logs read at the idle pace (`idle`), which is no retention: the
 * shared children are let go of all the same, as a read every 15 s keeps them no more current than
 * that, and an open page's are a second old at most. Its place in each store's log is kept in the
 * engine's own database, which the shared children answer.
 */
export function externalTailOf(options: ExternalEngineOptions): ExternalTail {
  const tables = new Set(options.stores.keys());
  return new ExternalTail({
    ...options,
    keep: options.host?.keep,
    places: logPlacesOf(() => options.children.db),
    retained: () => {
      if (options.memo.retains(tables) || options.shared.retains(tables) || options.warm()) {
        return true;
      }
      options.children.releaseExternal(tables);
      return false;
    },
    schedule: options.host?.schedule,
  });
}
