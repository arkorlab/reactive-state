import { recordResource } from '../program.ts';
import type { Database } from './database.ts';
import { describeThrown } from './errors.ts';
import type { Memo } from './memo.ts';
import type { Commit, CommitEvent, CommitListener, Core, Metrics } from './model.ts';
import type { PersonalViews } from './personal-views.ts';
import type { Sessions } from './sessions.ts';
import type { SharedChildren } from './shared-children.ts';
import type { SharedViews } from './shared-views.ts';

/**
 * One commit's transaction, then every dependent cache and listener: no record is kept, as every
 * table is the application's own.
 */
interface CommitState {
  readonly db: Database;
  readonly sessions: Sessions;
  readonly shared: SharedViews;
  readonly children: SharedChildren;
  readonly metrics: Metrics;
  readonly memo: Memo;
  readonly personal: PersonalViews;
  readonly listeners: ReadonlySet<CommitListener>;
  readonly report: Core['report'];
}

export class Committer {
  readonly #state: CommitState;

  constructor(state: CommitState) {
    this.#state = state;
  }

  /** What follows a commit, outside its transaction: the caches, the announcement. */
  #committed(event: CommitEvent, dirty: readonly string[]): void {
    this.#state.metrics.memoEvictions += this.#state.memo.evict(event.rows);
    this.#state.children.dirtyBy(event.rows);
    this.#state.shared.committed(dirty);
    // The commit is made whatever a listener does: one that throws changes neither its answer nor
    // what the others hear of it.
    for (const listener of this.#state.listeners) {
      try {
        listener(event);
      } catch (error) {
        // The authority's own log wherever it runs — stderr in Node, the object's log in workerd —
        // through the one writer both have.
        this.#state.report(
          error,
          { kind: 'commit' },
          `A commit listener failed: ${describeThrown(error)}`,
        );
      }
    }
  }

  /**
   * Commits a change of the application's tables, as a store's log or a write tells of it, or of a
   * session, in one transaction: the revision and, through `with`, what lands beside it — a write's
   * own record. What follows the commit outside SQLite follows it at once, before anything else
   * reads.
   */
  commit({ kind, resources = [], rows: given, with: alongside }: Commit): CommitEvent {
    // The rows as every reader of the commit is held to them, which `changedBy` gathers once.
    const rows = Object.freeze([...given]);
    // A change of an external table's log that tells not which record it was names none; a record
    // two rows name is named once.
    const records = [
      ...new Set(
        rows.flatMap((row) => (row.unknown === 'table' ? [] : [recordResource(row.table, row.id)])),
      ),
    ];
    const changed = [...records, ...resources];
    let dirty: readonly string[] = [];
    const revision = this.#state.db.transaction(() => {
      this.#state.sessions.sweep();
      const numbered = this.#state.db.advance();
      alongside?.(numbered);
      // The shared views the commit changes are dirty from the commit on: no answer of it, nor of
      // anything after it, outruns the mark. Nor of a personal view, which is answered outside the
      // queue (`personal-answer.ts`).
      dirty = this.#state.shared.dirtyBy(rows);
      this.#state.personal.committed(rows, numbered);
      return numbered;
    });
    // The personal views' marks landed with it.
    this.#state.personal.settled();
    // Fence every committed mutation before any cache or announcement can fail.
    this.#state.metrics.commits += 1;
    const event: CommitEvent = { changed, kind, revision, rows };
    this.#committed(event, dirty);
    return event;
  }
}
