import { heldOf, PERSONAL, type PersonalRow, RECENT_MS, warmedOf } from './personal-entry.ts';
import type { PersonalStore } from './personal-store.ts';

/**
 * What the personal views' registry reads of its rows as the authority starts (`PersonalViews.load`):
 * which rows it reads, within what is kept of each user, in all and in memory, before it reads any
 * (`chosenAtStart`); of a new build, which views of the last one's it takes, of users seen of late
 * (`warmedAtStart`); and, by the same bounds, which views a view kept since puts past them
 * (`excessOf`).
 */

/**
 * The keys of the rows a starting authority reads, the one used last first, within what is kept of
 * each user, in all and in memory (`budget`) — of what each row's reads and props take, read before
 * any of them — and those it lets go of instead.
 */
export function chosenAtStart(
  store: PersonalStore,
  budget: number,
): { readonly read: number; readonly gone: readonly string[] } {
  const gone: string[] = [];
  const users = new Map<string, number>();
  let read = 0;
  let held = 0;
  // Once one view is past what is kept in all or in memory, every view used before it is too.
  let full = false;
  for (const { held: characters, key, user } of store.sizes()) {
    const mine = users.get(user) ?? 0;
    const holds = heldOf(characters);
    full ||= read >= PERSONAL.all || held + holds > budget;
    if (full || mine >= PERSONAL.perUser) {
      gone.push(key);
    } else {
      users.set(user, mine + 1);
      read += 1;
      held += holds;
    }
  }
  return { gone, read };
}

/**
 * Writes, dirty under the keys of `buildId`, the views of other builds the build takes as it
 * starts (`warmedOf`): `PERSONAL.warm` of those used within `PERSONAL.unusedMs`, of users a view of
 * whose was used within `RECENT_MS` of `now`, the ones used last, of the components it runs, where
 * no view of its own holds the key — their keys; none of a registry told of no components. The
 * bounds of what is read as it starts hold them as any (`chosenAtStart`).
 */
export function warmedAtStart(
  store: PersonalStore,
  {
    buildId,
    components,
    now,
  }: {
    readonly buildId: string;
    readonly components: ReadonlySet<string> | undefined;
    readonly now: number;
  },
): ReadonlySet<string> {
  if (components === undefined) return new Set();
  const rows: PersonalRow[] = [];
  const others = store.others(buildId, {
    most: PERSONAL.warm,
    recent: now - RECENT_MS,
    since: now - PERSONAL.unusedMs,
  });
  for (const row of others) {
    const taken = warmedOf(row, buildId, components);
    if (taken !== undefined) rows.push(taken);
  }
  return rows.length === 0 ? new Set() : store.warm(rows);
}

/**
 * The keys past how many views are kept of a user and in all, those used longest ago: of the user's
 * keys `mine` and of every view's, `all`, each the one used longest ago first.
 */
export function excessOf(
  mine: ReadonlySet<string> | undefined,
  all: ReadonlyMap<string, unknown>,
): readonly string[] {
  const excess = new Set<string>();
  const own = mine ?? new Set<string>();
  for (const key of own) {
    if (own.size - excess.size <= PERSONAL.perUser) break;
    excess.add(key);
  }
  for (const key of all.keys()) {
    if (all.size - excess.size <= PERSONAL.all) break;
    excess.add(key);
  }
  return [...excess];
}
