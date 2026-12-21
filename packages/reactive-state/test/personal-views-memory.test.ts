import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { Database } from '../src/authority/database.ts';
import { Dependencies } from '../src/authority/dependencies.ts';
import { type Core, type Later, metricsAtStart, type Session } from '../src/authority/model.ts';
import { nodeSql } from '../src/authority/node-sql.ts';
import { NoticeCounts } from '../src/authority/notice-counts.ts';
import { type Keeping, personalAnswer } from '../src/authority/personal-answer.ts';
import { PersonalStore } from '../src/authority/personal-store.ts';
import { type PersonalOptions, PersonalViews } from '../src/authority/personal-views.ts';
import type { SqlDriver } from '../src/authority/sql.ts';
import type { Root, View } from '../src/authority/views.ts';

/**
 * The registry of personal views itself (`personal-views.ts`), over an authority's SQLite in
 * memory: what memory holds of the views is bounded in bytes — a view's body, what it read and its
 * props — the bodies let go of first, then the views used longest ago, whole, rows and all, and no
 * more read as it starts; no view past what one may hold is kept. A row never stays ready behind
 * a view a commit made dirty, nor behind one it could not let go of; a view evaluated again alike
 * writes its clocks and status alone. An answer that throws is neither counted nor taken as a use.
 */

const BUILD = 'b_memory';
const START = 1_000_000;

/** Alice's session of the application's own, as the authority resolves it. */
const ALICE: Session = { expires: START + 3_600_000, id: 'app.k.alice', key: 'k', userId: 'alice' };

/** A note's root, by its id. */
function rootOf(id: string): Root {
  return { component: 'components/note', props: { id } };
}

/** A view of `text` that read each of `records`, notes by a query of each id. */
function viewOf(text: string, records: readonly string[] = ['a']): View {
  const dependencies = new Dependencies();
  for (const id of records) {
    dependencies.query('notes', { id });
  }
  return {
    assembly: { deferred: [], fields: {}, parts: {}, tree: text },
    dependencies,
    digest: `digest:${text}`,
    named: {},
    revision: 1,
    shown: {},
    status: 'rendered',
  };
}

/** `count` ids of notes, of eight characters each. */
function idsOf(count: number): readonly string[] {
  return Array.from({ length: count }, (_, index) => `n${String(index).padStart(7, '0')}`);
}

/** 150 ids of notes for the view `view`, each of ten emoji: two UTF-16 units a code point. */
function emojiIdsOf(view: string): readonly string[] {
  return Array.from(
    { length: 150 },
    (_, index) => `${'\u{1F600}'.repeat(10)}${view}${String(index)}`,
  );
}

/** The row of notes `id`, as a commit of a change of its text holds it. */
function changeOf(id: string) {
  return [{ after: { text: 'after' }, before: { text: 'before' }, id, table: 'notes' }];
}

interface Opened {
  readonly sql: SqlDriver;
  readonly db: Database;
  readonly store: PersonalStore;
  readonly views: PersonalViews;
  /** Records `view` of `root` for Alice, its row written as a turn writes it after its answer. */
  readonly record: (root: Root, view: View) => Promise<void>;
  /** The status the row of `root` holds, if any. */
  readonly status: (root: Root) => unknown;
  readonly rows: () => number;
  /** A registry over the same database, of `options`, read as an authority starts. */
  readonly reopened: (options?: Partial<PersonalOptions>) => PersonalViews;
}

/** A registry over a database in memory, read as an authority starts. */
function opened(options: Partial<PersonalOptions> = {}): Opened {
  const sql = nodeSql(':memory:');
  onTestFinished(() => {
    sql.close();
  });
  const db = new Database(sql);
  const store = new PersonalStore(sql);
  const make = (given: Partial<PersonalOptions>): PersonalViews => {
    const made = new PersonalViews({
      buildId: BUILD,
      clock: () => START,
      external: new Set(),
      metrics: metricsAtStart(),
      report: vi.fn(),
      revision: () => db.revision(),
      store,
      ...given,
    });
    made.load();
    return made;
  };
  const views = make(options);
  return {
    db,
    record: async (root, view) => {
      const left: (() => Promise<void>)[] = [];
      const later: Later = (work) => {
        left.push(work);
      };
      views.record(ALICE, root, view, { fence: '', later, rendered: START });
      for (const work of left) {
        await work();
      }
    },
    reopened: (given = {}) => make({ ...options, ...given }),
    rows: () => Number(sql.get('SELECT count(*) AS rows FROM personal_views')?.['rows']),
    sql,
    status: (root) => {
      const key = views.find(ALICE.userId, root)?.key;
      return key === undefined
        ? undefined
        : sql.get('SELECT status FROM personal_views WHERE key = ?', key)?.['status'];
    },
    store,
    views,
  };
}

describe('what memory holds of the personal views', () => {
  it('lets go of the view used longest ago, row and all, past the budget', async () => {
    // Each view's reads take about 2,600 characters of JSON, some 22 KiB counted: two fit.
    const { record, rows, views } = opened({ heldBytes: 65_536 });

    await record(rootOf('one'), viewOf('one', idsOf(150)));
    await record(rootOf('two'), viewOf('two', idsOf(150)));
    await record(rootOf('three'), viewOf('three', idsOf(150)));

    expect({ rows: rows(), views: views.size }).toStrictEqual({ rows: 2, views: 2 });
    expect(views.find(ALICE.userId, rootOf('one'))).toBeUndefined();
    expect(views.find(ALICE.userId, rootOf('three'))?.status).toBe('ready');
  });

  it('lets go of bodies before views, and reads one again of its row', async () => {
    const body = 'x'.repeat(20_000);
    const { record, views } = opened({ heldBytes: 65_536 });

    await record(rootOf('one'), viewOf(`one${body}`));
    await record(rootOf('two'), viewOf(`two${body}`));
    const first = views.find(ALICE.userId, rootOf('one'));

    expect(views.size).toBe(2);
    expect(first?.text).toBeUndefined();
    expect(first === undefined ? undefined : views.body(first)?.tree).toBe(`one${body}`);
  });

  it('keeps no view whose reads take more than one view may hold', async () => {
    const { record, rows, views } = opened();

    await record(rootOf('wide'), viewOf('wide', idsOf(12_000)));

    expect({ rows: rows(), views: views.size }).toStrictEqual({ rows: 0, views: 0 });
  });

  it('reads no more as it starts than the budget holds, the views used last first', async () => {
    const { record, reopened, rows } = opened();
    for (const id of ['one', 'two', 'three']) {
      await record(rootOf(id), viewOf(id, idsOf(150)));
    }

    const small = reopened({ heldBytes: 65_536 });

    expect({ rows: rows(), views: small.size }).toStrictEqual({ rows: 2, views: 2 });
    expect(small.find(ALICE.userId, rootOf('one'))).toBeUndefined();
  });
});

describe('what memory holds of a view, as an authority starts', () => {
  it('counts a body read of its row in UTF-16 units, characters beyond the first plane too', async () => {
    // Two bodies of 4,000 emoji each, 8,000 units of JSON, 16,000 bytes counted: one fits.
    const emoji = '\u{1F600}'.repeat(4000);
    const { record, reopened } = opened({ heldBytes: 24_000 });
    await record(rootOf('one'), viewOf(`one${emoji}`));
    await record(rootOf('two'), viewOf(`two${emoji}`));
    const started = reopened();
    const one = started.find(ALICE.userId, rootOf('one'));
    const two = started.find(ALICE.userId, rootOf('two'));

    const bodies = [one, two].map((entry) =>
      entry === undefined ? undefined : started.body(entry),
    );

    expect(bodies.map((body) => body?.tree)).toStrictEqual([`one${emoji}`, `two${emoji}`]);
    expect([one?.text, two?.text].filter((text) => text !== undefined)).toHaveLength(1);
  });

  it('counts no fewer UTF-16 units than what views read take, as it chooses which rows to read', async () => {
    // Each view's reads, of ids of emoji, take some 4,950 units of JSON — 41 KiB counted: two
    // fit; of code points, some 3,450 — three would seem to.
    const { record, reopened, store } = opened();
    for (const view of ['one', 'two', 'three']) {
      await record(rootOf(view), viewOf(view, emojiIdsOf(view)));
    }
    const read = vi.spyOn(store, 'rows');

    const started = reopened({ heldBytes: 100_000 });
    const [rows] = read.mock.results.map((result) => (result.value as readonly unknown[]).length);

    expect(rows).toBeGreaterThan(0);
    expect(rows).toBeLessThanOrEqual(2);
    expect(started.size).toBe(rows);
  });
});

describe('a personal view’s row', () => {
  it('is marked dirty by a commit, though it is of the view a newer one replaced', async () => {
    const { record, status, store, views } = opened();
    await record(rootOf('a'), viewOf('A'));
    vi.spyOn(store, 'put').mockImplementationOnce(() => {
      throw new Error('The storage failed.');
    });
    await record(rootOf('a'), viewOf('A2'));

    views.committed(changeOf('a'), 2);

    expect(views.find(ALICE.userId, rootOf('a'))?.status).toBe('dirty');
    expect(status(rootOf('a'))).toBe('dirty');
  });

  it('is left dirty where the view it is of could not be let go of', async () => {
    const { record, status, store, views } = opened();
    await record(rootOf('a'), viewOf('A'));
    vi.spyOn(store, 'delete').mockImplementationOnce(() => {
      throw new Error('The storage failed.');
    });

    views.drop(ALICE, rootOf('a'));

    expect(status(rootOf('a'))).toBe('dirty');
  });

  it('is read by no authority that starts after a commit once it could not be marked', async () => {
    const { db, record, reopened, store, views } = opened();
    await record(rootOf('a'), viewOf('A'));
    vi.spyOn(store, 'delete').mockImplementationOnce(() => {
      throw new Error('The storage failed.');
    });
    vi.spyOn(store, 'dirty').mockImplementationOnce(() => {
      throw new Error('The storage failed.');
    });
    views.drop(ALICE, rootOf('a'));
    // A commit, as the engine's transaction makes it: the revision moves, and the views are held.
    db.transaction(() => {
      const revision = db.advance();
      views.committed(changeOf('b'), revision);
    });

    expect(reopened().size).toBe(0);
  });

  it('is written whole where a view changed, and only its clocks and status where it did not', async () => {
    const { record, store } = opened();
    const put = vi.spyOn(store, 'put');
    await record(rootOf('a'), viewOf('A'));
    await record(rootOf('a'), viewOf('A2'));
    const changed = put.mock.calls.length;

    await record(rootOf('a'), viewOf('A2'));

    expect({ alike: put.mock.calls.length - changed, changed }).toStrictEqual({
      alike: 0,
      changed: 2,
    });
  });
});

describe('the views a new build takes of the last one’s', () => {
  it('are no more than memory holds, those used last, dirty under its own keys; no row of the last build is left', async () => {
    const { record, reopened, sql } = opened();
    for (const id of ['one', 'two', 'three']) {
      await record(rootOf(id), viewOf(id, idsOf(150)));
    }

    // Each view's reads take about 2,600 characters of JSON, some 22 KiB counted: two fit.
    const taken = reopened({
      buildId: 'b_next',
      components: new Set(['components/note']),
      heldBytes: 65_536,
    });
    const builds = sql
      .all('SELECT build, count(*) AS views FROM personal_views GROUP BY build')
      .map((row) => ({ ...row }));
    const statuses = ['one', 'two', 'three'].map(
      (id) => taken.find(ALICE.userId, rootOf(id))?.status,
    );

    expect(taken.size).toBe(2);
    expect(builds).toStrictEqual([{ build: 'b_next', views: 2 }]);
    // Of one use each, at the same time: the last of the keys first.
    expect(statuses.filter((status) => status === 'dirty')).toHaveLength(2);
  });

  it('are none of a component the new build does not run', async () => {
    const { record, reopened, rows } = opened();
    await record(rootOf('one'), viewOf('one'));

    const taken = reopened({ buildId: 'b_next', components: new Set(['components/other']) });

    expect({ rows: rows(), views: taken.size }).toStrictEqual({ rows: 0, views: 0 });
  });
});

describe('an answer of a personal view', () => {
  it('is neither counted nor taken as a use where making it throws', async () => {
    const { record, views } = opened();
    // Props too long for a subscription, which `frameOf` refuses (413) as it makes the frame.
    const root: Root = { component: 'components/note', props: { pad: 'x'.repeat(5000) } };
    await record(root, viewOf('A'));
    const metrics = metricsAtStart();
    const core = {
      clock: () => START + 1,
      db: { fieldOperations: () => [], revision: () => 1 },
      metrics,
      noticeCounts: new NoticeCounts(),
      registry: { buildId: BUILD },
      secret: 'secret',
    } as unknown as Core;
    // Of a view of no table read through a store: nothing asks the logs' tail, or the holds.
    const keeping = { core, personal: views, view: vi.fn() } as unknown as Keeping;

    let thrown: unknown;
    try {
      personalAnswer(keeping, ALICE, root, true);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({ status: 413 });
    expect({
      answers: metrics.personalAnswers,
      observed: views.find(ALICE.userId, root)?.observed,
    }).toStrictEqual({ answers: 0, observed: START });
  });
});
