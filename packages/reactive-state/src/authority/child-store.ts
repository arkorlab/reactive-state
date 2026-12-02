import { randomBytes } from 'node:crypto';

import { integer, text } from './rows.ts';
import type { SqlDriver } from './sql.ts';

/**
 * The generations of the shared children, as the authority's SQLite keeps them (`children`): for
 * each child, the generation it was rendered at last and a digest of that rendering, and in `meta`
 * the last generation any child was given. A generation names one rendering of one child for as
 * long as the database lasts — a host keeps the rendering by it (`RenderedShared`) — so a restarted
 * authority goes on from the last one, and gives a child its kept generation again where it renders
 * alike. Written only where a child is given a generation, never where a render takes one.
 *
 * And the database's own name (`instance`), made once as the database is: what a child's key is
 * made of, beside the build, the component and its props — the database another authority opens
 * anew numbers its generations from the first again, and a host's cache of the first's renderings
 * is never another's.
 */

/** How many children the table keeps: past it, those given their generation longest ago go. */
const MOST_KEPT = 10_000;
/** The bytes of a database's name. */
const INSTANCE_BYTES = 16;

/** A child's generation, and the digest of the rendering it names. */
export interface KeptChild {
  readonly generation: number;
  readonly digest: string;
}

export class ChildStore {
  readonly #sql: SqlDriver;
  readonly #clock: () => number;

  constructor(sql: SqlDriver, clock: () => number) {
    this.#sql = sql;
    this.#clock = clock;
  }

  /** The database's own name, made the first time it is asked for and kept in `meta` from then on. */
  instance(): string {
    const kept = this.#sql.get("SELECT value FROM meta WHERE key = 'child_instance'")?.['value'];
    if (typeof kept === 'string') {
      return kept;
    }
    const made = randomBytes(INSTANCE_BYTES).toString('hex');
    this.#sql.run("INSERT INTO meta VALUES ('child_instance', ?)", made);
    return made;
  }

  /** The generation `key` was given last, and its rendering's digest; none for a child never given one. */
  kept(key: string): KeptChild | undefined {
    const row = this.#sql.get('SELECT generation, digest FROM children WHERE key = ?', key);
    return row === undefined
      ? undefined
      : { digest: text(row, 'digest'), generation: integer(row, 'generation') };
  }

  /**
   * A generation no child of this database was given before — one more than the last, in `meta` —
   * given to `key`, of the rendering `digest`; the children given theirs longest ago let go of past
   * `MOST_KEPT`, whose next rendering is given a new generation in turn.
   */
  give(key: string, digest: string): number {
    return this.#sql.transaction(() => {
      this.#sql.run("INSERT OR IGNORE INTO meta VALUES ('child_generation', '0')");
      this.#sql.run(
        "UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'child_generation'",
      );
      const generation = Number(
        this.#sql.get("SELECT value FROM meta WHERE key = 'child_generation'")?.['value'],
      );
      this.#sql.run(
        'INSERT OR REPLACE INTO children (key, generation, digest, given) VALUES (?, ?, ?, ?)',
        key,
        generation,
        digest,
        this.#clock(),
      );
      this.#sql.run(
        'DELETE FROM children WHERE key IN (SELECT key FROM children ORDER BY given DESC, generation DESC LIMIT -1 OFFSET ?)',
        MOST_KEPT,
      );
      return generation;
    });
  }
}
