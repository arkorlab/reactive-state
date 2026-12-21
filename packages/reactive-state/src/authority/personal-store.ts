import type { PersonalRow } from './personal-entry.ts';
import { integer, type Row, text } from './rows.ts';
import type { SqlDriver } from './sql.ts';

/**
 * The personal views as the authority's SQLite keeps them (`personal_views`): each view's row, its
 * body beside it, and in `meta` the revision of the last commit that held the views to what they
 * read (`personal:revision`) — a commit of an authority that knows nothing of the views moves the
 * database's revision and not that, which tells the next authority that does to trust no row.
 */

const REVISION = 'personal:revision';

/** A view's key and user, and how many characters of JSON what it read and its props take. */
interface Size {
  readonly key: string;
  readonly user: string;
  readonly held: number;
}

function sizeOf(row: Row): Size {
  return { held: integer(row, 'held'), key: text(row, 'key'), user: text(row, 'user') };
}

export class PersonalStore {
  readonly #sql: SqlDriver;

  /**
   * Of the authority's SQLite, its table of views given the column of their fences where an earlier
   * build made it of none: its rows' fences are none, so each is evaluated once as it is next asked
   * for under one. Outside `SCHEMA_VERSION`, as `personal_views` came: an authority of before names
   * each column it reads and writes, and opens the database still, the column's default filling
   * the rows it writes.
   */
  constructor(sql: SqlDriver) {
    this.#sql = sql;
    try {
      sql.get('SELECT fence FROM personal_views LIMIT 1');
    } catch {
      sql.run("ALTER TABLE personal_views ADD COLUMN fence TEXT NOT NULL DEFAULT ''");
    }
  }

  /** Whether any view is kept. */
  any(): boolean {
    return this.#sql.get('SELECT 1 AS one FROM personal_views LIMIT 1') !== undefined;
  }

  /** Every view's row but its body, used longest ago first. */
  rows(): readonly Row[] {
    return this.#sql.all(
      'SELECT key, build, user, component, props, status, shows, digest, dependencies, rendered, observed, fence FROM personal_views ORDER BY observed, key',
    );
  }

  /**
   * Each view's key and user, and how many UTF-16 units of JSON what it read and its props take at
   * most (`held`), the one used last first: what decides which a starting authority reads, before
   * it reads any. SQLite measures text in code points (`length`), of which a character beyond the
   * first plane is one unit too few, and in bytes of UTF-8 (`CAST … AS BLOB`), never fewer than
   * its units: the lesser of twice the one and the other is never fewer than the units — exact of
   * ASCII and of characters beyond the first plane, twice the units at most of the others.
   */
  sizes(): readonly Size[] {
    const rows = this.#sql.all(
      'SELECT key, user, min(2 * length(dependencies), length(CAST(dependencies AS BLOB))) + min(2 * length(props), length(CAST(props AS BLOB))) AS held FROM personal_views ORDER BY observed DESC, key DESC',
    );
    return rows.map((row) => sizeOf(row));
  }

  /**
   * The rows of other builds than `build` used since `since`, of users a view of whose was used
   * since `recent`, the one used last first, `most` at most: those a new build takes (`warmedOf`).
   */
  others(
    build: string,
    {
      most,
      recent,
      since,
    }: { readonly since: number; readonly recent: number; readonly most: number },
  ): readonly Row[] {
    return this.#sql.all(
      'SELECT key, build, user, component, props, shows, digest, dependencies, external, observed, fence FROM personal_views WHERE build != ? AND observed >= ? AND user IN (SELECT user FROM personal_views GROUP BY user HAVING max(observed) >= ?) ORDER BY observed DESC, key DESC LIMIT ?',
      build,
      since,
      recent,
      most,
    );
  }

  /**
   * Writes each of `rows`, a view a new build takes of the last one's, dirty and of no body, where
   * no row holds its key: the keys of those written.
   */
  warm(rows: readonly PersonalRow[]): ReadonlySet<string> {
    const written = new Set<string>();
    this.#sql.transaction(() => {
      for (const row of rows) {
        if (
          this.#sql.get('SELECT 1 AS one FROM personal_views WHERE key = ?', row.key) !== undefined
        ) {
          continue;
        }
        this.#sql.run(
          "INSERT INTO personal_views (key, build, user, component, props, status, shows, digest, dependencies, external, rendered, observed, body, fence) VALUES (?, ?, ?, ?, ?, 'dirty', ?, ?, ?, ?, 0, ?, '', ?)",
          row.key,
          row.build,
          row.user,
          row.component,
          row.props,
          row.shows,
          row.digest,
          row.dependencies,
          row.external ? 1 : 0,
          row.observed,
          row.fence,
        );
        written.add(row.key);
      }
    });
    return written;
  }

  /** Writes of each view its last use alone (`observed`): what the answers wrote none of. */
  observe(uses: readonly { readonly key: string; readonly observed: number }[]): void {
    this.#sql.transaction(() => {
      for (const { key, observed } of uses) {
        this.#sql.run('UPDATE personal_views SET observed = ? WHERE key = ?', observed, key);
      }
    });
  }

  /** The body of the view `key`, as JSON; none of a view not kept. */
  body(key: string): string | undefined {
    const value = this.#sql.get('SELECT body FROM personal_views WHERE key = ?', key)?.['body'];
    return typeof value === 'string' ? value : undefined;
  }

  /** The revision of the last commit that held the views to what they read; none where none did. */
  revision(): number | undefined {
    const value = this.#sql.get('SELECT value FROM meta WHERE key = ?', REVISION)?.['value'];
    return typeof value === 'string' ? Number(value) : undefined;
  }

  /** Keeps `revision` as that of the last commit that held the views to what they read. */
  keepRevision(revision: number): void {
    this.#sql.run('INSERT OR REPLACE INTO meta VALUES (?, ?)', REVISION, String(revision));
  }

  /**
   * Forgets the revision the rows were held to (`personal:revision`): one small write of `meta`,
   * of which the next start reads no row — what a mark that could not be written leaves the
   * registry to say durably, where this lands.
   */
  forgetRevision(): void {
    this.#sql.run('DELETE FROM meta WHERE key = ?', REVISION);
  }

  /**
   * Marks every row dirty and keeps `revision`, together: what makes the rows trusted again once a
   * mark could not be written. A view evaluated meanwhile wrote no row, so a row may be older than
   * its view: no row is answered after a start until its view is written again.
   */
  retrust(revision: number): void {
    this.#sql.transaction(() => {
      this.#sql.run("UPDATE personal_views SET status = 'dirty'");
      this.keepRevision(revision);
    });
  }

  /**
   * Writes a view's row, and its body, in the last one's place; the database at `revision`, which
   * is kept with it — but where `revision` is none: the revision kept is the database's already.
   */
  put(row: PersonalRow, body: string, revision: number | undefined): void {
    this.#sql.transaction(() => {
      this.#sql.run(
        'INSERT OR REPLACE INTO personal_views (key, build, user, component, props, status, shows, digest, dependencies, external, rendered, observed, body, fence) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        row.key,
        row.build,
        row.user,
        row.component,
        row.props,
        row.status,
        row.shows,
        row.digest,
        row.dependencies,
        row.external ? 1 : 0,
        row.rendered,
        row.observed,
        body,
        row.fence,
      );
      if (revision !== undefined) this.keepRevision(revision);
    });
  }

  /**
   * Writes of the view `key` its status and clocks alone, where it was evaluated again alike: its
   * body and what it read are its row's already. The database at `revision`, as `put` keeps it.
   */
  touch(
    key: string,
    clocks: { status: string; rendered: number; observed: number },
    revision: number | undefined,
  ): void {
    this.#sql.transaction(() => {
      this.#sql.run(
        'UPDATE personal_views SET status = ?, rendered = ?, observed = ? WHERE key = ?',
        clocks.status,
        clocks.rendered,
        clocks.observed,
        key,
      );
      if (revision !== undefined) this.keepRevision(revision);
    });
  }

  /** Marks the view `key` dirty: inside the transaction of the commit that changed what it read. */
  dirty(key: string): void {
    this.#sql.run("UPDATE personal_views SET status = 'dirty' WHERE key = ?", key);
  }

  /** Marks every view of `user` dirty: what the application's server said changed of the user. */
  dirtyOf(user: string): void {
    this.#sql.run("UPDATE personal_views SET status = 'dirty' WHERE user = ?", user);
  }

  /** Lets go of the views `keys`. */
  delete(keys: readonly string[]): void {
    this.#sql.transaction(() => {
      for (const key of keys) {
        this.#sql.run('DELETE FROM personal_views WHERE key = ?', key);
      }
    });
  }

  /** Lets go of every view. */
  clear(): void {
    this.#sql.run('DELETE FROM personal_views');
  }

  /**
   * Lets go of the views no authority of `build` answers — another build's — and of those used
   * last before `before`. One that read a table through a store (`external`) is kept as any: the
   * first answer of it after a start reads the logs first, from the place the authority kept.
   */
  sweep(build: string, before: number): void {
    this.#sql.run('DELETE FROM personal_views WHERE build != ? OR observed < ?', build, before);
  }
}
