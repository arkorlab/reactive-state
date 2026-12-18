import type { Database } from './database.ts';

/**
 * Where the authority is in each followed store's log, as its own database keeps it across a start:
 * the log's epoch and the last entry read of it, by the store's name, in `meta`
 * (`Database.logPlace`). A follower reads its store's at its first read of the log, and not before —
 * a start reads none — and reads on from there: what the log gained while no authority ran, and
 * nothing where it did not move. The place is saved after the commit of what a read told, never
 * before it: an authority that ends between the two reads the same page of the log again, and
 * tells it once more than it need. One that kept none, or whose log is another than the place is
 * of — another epoch, entries let go of past it, a head behind it — takes every record of the
 * store's tables for changed, once (`ExternalFollower`). The place of a store the database declares
 * no more stays as it was kept.
 */

/**
 * A place in a store's log: which log it is of, the last entry read of it, and the log's own clock
 * as the read reached it (`at`, in milliseconds), of a store whose log keeps one. An entry numbered
 * as the place is and written after that is of another history than the place: of a database
 * restored to a past time and written past the place since (`ExternalFollower`). A place kept with
 * no clock — of a store that tells none, or by an authority of before one was kept — is read on from
 * as it is.
 */
export interface LogPlace {
  readonly epoch: string;
  readonly seq: number;
  readonly at?: number | undefined;
}

/** The places an authority keeps of its stores' logs, each by its store's name. */
export interface LogPlaces {
  /** The place kept of the log of `store`: none where none was, or what was kept reads as none. */
  readonly of: (store: string) => LogPlace | undefined;
  /** Keeps `place` as the log of `store`'s, in place of the one before. */
  readonly keep: (store: string, place: LogPlace) => void;
}

/** Whether `value` is an entry's number, as a log gives one: a whole number, none below the first. */
function entryNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * The place `kept` holds, as `keep` wrote one: none of text that is no JSON, or of JSON that is no
 * place — written by another authority than this one, or by none — which a follower reads as a
 * store it kept no place of.
 */
function placeOf(kept: string): LogPlace | undefined {
  let read: unknown;
  try {
    read = JSON.parse(kept);
  } catch {
    return undefined;
  }
  if (typeof read !== 'object' || read === null) return undefined;
  const epoch: unknown = Reflect.get(read, 'epoch');
  const seq: unknown = Reflect.get(read, 'seq');
  if (typeof epoch !== 'string' || epoch === '' || !entryNumber(seq)) return undefined;
  const at: unknown = Reflect.get(read, 'at');
  if (at === undefined) return { epoch, seq };
  // A clock is a whole number of milliseconds, as an entry's number is whole: any other is no place.
  return entryNumber(at) ? { at, epoch, seq } : undefined;
}

/** The places kept in the database `db` answers, asked for as a place is read or kept alone. */
export function logPlacesOf(db: () => Database): LogPlaces {
  return {
    keep: (store, { at, epoch, seq }) => {
      db().keepLogPlace(store, JSON.stringify({ epoch, seq, ...(at !== undefined && { at }) }));
    },
    of: (store) => {
      const kept = db().logPlace(store);
      return kept === undefined ? undefined : placeOf(kept);
    },
  };
}
