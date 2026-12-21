import { eq } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { Dependencies } from '../src/authority/dependencies.ts';
import {
  Diagnostics,
  type DiagnosticsHost,
  diagnosticsEveryOf,
} from '../src/authority/diagnostics.ts';
import { Engine } from '../src/authority/index.ts';
import { nextTurn } from '../src/authority/turns.ts';
import { type ComponentProgram, PROTOCOL_VERSION } from '../src/program.ts';
import { tableReads } from '../src/server/context.ts';
import { engineOf, openedWith } from './support/drizzle.ts';
import { logStore } from './support/follow-store.ts';
import { itemsReadThrough } from './support/followed-items.ts';

const tasks = pgTable('tasks', { id: text().primaryKey(), title: text() });
const schema = { tasks };
const DDL = `
  CREATE TABLE tasks (id text PRIMARY KEY, title text);
  INSERT INTO tasks VALUES ('t1', 'First'), ('t2', 'Second');
`;

/** A component every visitor shares, whose statement reads a table whole. */
const SHARED: ComponentProgram = {
  buildId: 'b',
  component: 'components/shared',
  evaluate: async (_props, $) => {
    await tableReads()?.(() => Promise.resolve([{ table: 'items', where: {} }]));
    return $.h('p', null, 'shared');
  },
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

/** A page reading one task by its key, or every task, whose open stream hears every commit. */
async function rendering(read: 'one' | 'every') {
  const setup = await openedWith(schema, DDL);
  const rendered = await engineOf(setup, async (_props, $) => {
    const rows =
      read === 'one'
        ? await setup.orm.select().from(tasks).where(eq(tasks.id, 't1'))
        : await setup.orm.select().from(tasks);
    return $.h('p', null, rows[0]?.title ?? '');
  });
  const shown = await rendered.rendered();
  const stream = await rendered.engine.watch(rendered.session, shown.frame.subscription);
  rendered.engine.onCommit((event) => {
    stream.dependsOn(event);
  });
  return { ...rendered, setup };
}

/** The reads and wakes the authority counted so far, of the one component of `rendering`. */
async function followed({ engine }: Awaited<ReturnType<typeof rendering>>) {
  const { follow } = await engine.stats();
  return { reads: follow.reads, again: follow.rendersAgain['components/drizzle'] };
}

/** A report of its own clock, of what `host` tells it, and what it writes to the log. */
function reporting(everyMs: number | undefined, host: DiagnosticsHost = {}) {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {
    // Asserted in each test, kept out of the output.
  });
  let now = 0;
  const clock = (): number => now;
  return {
    diagnostics: new Diagnostics(clock, everyMs, host),
    info,
    pass: (ms: number): void => {
      now += ms;
    },
  };
}

describe('what the authority counts of what it follows', { timeout: 20_000 }, () => {
  it('counts a read by its rows, and leaves the table of the schema out', async () => {
    const { reads } = await followed(await rendering('one'));

    expect(reads['tasks']?.whole).toBe(0);
    expect(reads['tasks']?.keyed).toBeGreaterThan(0);
    expect(Object.keys(reads)).toStrictEqual(['tasks']);
  });

  it('counts a read of a table whole', async () => {
    const { reads } = await followed(await rendering('every'));

    expect(reads['tasks']?.keyed).toBe(0);
    expect(reads['tasks']?.whole).toBeGreaterThan(0);
  });

  it('counts the reads of a render every visitor shares', async () => {
    const store = logStore(() => Promise.resolve({ changes: [], epoch: 'e', floor: 0, head: 0 }));
    const engine = new Engine({
      buildId: 'b',
      database: itemsReadThrough(store),
      programs: [SHARED],
      routes: [
        {
          blocking: true,
          middleware: [],
          page: 'items/page.tsx',
          params: [],
          props: {},
          root: SHARED.component,
          route: '/items',
          shared: true,
        },
      ],
    });
    onTestFinished(async () => {
      await engine.close();
    });

    await engine.renderShared(null, { build: 'b', props: {}, route: '/items' });

    expect((await engine.stats()).follow.reads).toStrictEqual({ items: { keyed: 0, whole: 1 } });
  });

  it('says a stream woke for a row it named, and slept through one it did not', async () => {
    const rendered = await rendering('one');

    await rendered.setup.pg.query("UPDATE tasks SET title = 'x' WHERE id = 't2'");
    await rendered.engine.poke();

    expect((await followed(rendered)).again).toBeUndefined();

    await rendered.setup.pg.query("UPDATE tasks SET title = 'y' WHERE id = 't1'");
    await rendered.engine.poke();

    expect((await followed(rendered)).again).toStrictEqual({ tasks: { row: 1 } });
  });

  it('says a stream woke because it read a table whole', async () => {
    const rendered = await rendering('every');

    await rendered.setup.pg.query("UPDATE tasks SET title = 'x' WHERE id = 't2'");
    await rendered.engine.poke();

    expect((await followed(rendered)).again).toStrictEqual({ tasks: { whole: 1 } });
  });

  it('says a stream woke because the log told of the table alone', async () => {
    const rendered = await rendering('one');

    await rendered.setup.pg.query('TRUNCATE tasks');
    await rendered.engine.poke();

    expect((await followed(rendered)).again).toStrictEqual({ tasks: { table: 1 } });
  });
});

describe('why a commit changed what was read', () => {
  const row = { table: 'tasks', id: 't1', before: { k: 'a' }, after: { k: 'a' } };

  it('names a row a query named before one it reads of a table whole', () => {
    const dependencies = new Dependencies();
    dependencies.query('tasks', {});
    dependencies.query('tasks', { k: 'a' });

    expect(dependencies.causeOf([row])).toStrictEqual({ table: 'tasks', cause: 'row' });
  });

  it('names a row a query named, though another row of the commit tells not which', () => {
    const dependencies = new Dependencies();
    dependencies.query('tasks', { k: 'a' });
    const unknown = {
      table: 'tasks',
      id: '',
      before: null,
      after: null,
      unknown: 'table',
    } as const;

    expect(dependencies.causeOf([unknown, row])).toStrictEqual({ table: 'tasks', cause: 'row' });
  });

  it('names a read of a table, of a row that tells not which record', () => {
    const dependencies = new Dependencies();
    dependencies.query('tasks', { k: 'a' });
    const unknown = {
      table: 'tasks',
      id: '',
      before: null,
      after: null,
      unknown: 'table',
    } as const;

    expect(dependencies.causeOf([unknown])).toStrictEqual({ table: 'tasks', cause: 'table' });
  });

  it('names nothing of a commit that changed nothing read', () => {
    const dependencies = new Dependencies();
    dependencies.query('tasks', { k: 'b' });

    expect(dependencies.causeOf([row])).toBeUndefined();
  });

  it('agrees with `changedBy`', () => {
    const dependencies = new Dependencies();
    dependencies.query('tasks', { k: 'a' });

    expect(dependencies.causeOf([row]) !== undefined).toBe(dependencies.changedBy([row]));
  });
});

describe('the report of what the authority counts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([undefined, '', 'off', '1', 'ON', true])('is not asked for by %s', (setting) => {
    expect(diagnosticsEveryOf(setting)).toBeUndefined();
  });

  it('is asked for by `on`, a minute apart', () => {
    expect(diagnosticsEveryOf('on')).toBe(60_000);
  });

  it('says nothing unless it was asked to', () => {
    const { diagnostics, info, pass } = reporting(undefined);

    pass(1_000_000);
    diagnostics.read([{ table: 'tasks', where: {} }]);
    diagnostics.report();

    expect(info).not.toHaveBeenCalled();
    expect(diagnostics.stats.reads).toStrictEqual({ tasks: { keyed: 0, whole: 1 } });
  });

  it('reports at most once an interval, and not of an interval of nothing', () => {
    const { diagnostics, info, pass } = reporting(60_000);

    diagnostics.report();

    expect(info).not.toHaveBeenCalled();

    diagnostics.read([{ table: 'tasks', where: { k_id: 'secret-value' } }]);
    diagnostics.report();
    diagnostics.read([{ table: 'tasks', where: { k_id: 'secret-value' } }]);
    diagnostics.report();

    expect(info).toHaveBeenCalledTimes(1);

    pass(60_000);
    diagnostics.report();

    expect(info).toHaveBeenCalledTimes(2);
    expect(info.mock.lastCall?.[0]).toContain('"keyed":2');

    pass(60_000);
    diagnostics.report();

    expect(info).toHaveBeenCalledTimes(2);
  });

  it('holds tables and counts, and no value a read named', () => {
    const { diagnostics, info } = reporting(60_000);

    diagnostics.read([{ table: 'tasks', where: { k_email: 'someone@example.test' } }]);
    diagnostics.report();

    expect(info.mock.lastCall?.[0]).not.toContain('example.test');
    expect(info.mock.lastCall?.[0]).not.toContain('k_email');
  });

  it('leaves no report in the way of the call it follows', () => {
    const { diagnostics, info } = reporting(60_000);
    info.mockImplementation(() => {
      throw new Error('no console');
    });

    diagnostics.read([{ table: 'tasks', where: {} }]);

    expect(() => {
      diagnostics.report();
    }).not.toThrow();
  });

  it('hands out what it counted so far, which a later count leaves as it was', () => {
    const { diagnostics } = reporting(undefined);
    diagnostics.read([{ table: 'tasks', where: {} }]);
    diagnostics.timed('components/board', 'new Date()');
    const { reads, timed } = diagnostics.stats;

    diagnostics.read([{ table: 'tasks', where: {} }]);
    diagnostics.timed('components/board', 'new Date()');

    expect(reads).toStrictEqual({ tasks: { keyed: 0, whole: 1 } });
    expect(timed).toStrictEqual({ 'components/board': { 'new Date()': 1 } });
  });

  it('counts a root’s renders that read untracked by the read, and reports them', () => {
    const { diagnostics, info } = reporting(60_000);

    diagnostics.timed('components/board', 'new Date()');
    diagnostics.timed('components/board', 'Date.now()');
    diagnostics.timed('components/board', 'new Date()');
    diagnostics.report();

    expect(diagnostics.stats.timed).toStrictEqual({
      'components/board': { 'Date.now()': 1, 'new Date()': 2 },
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.lastCall?.[0]).toContain(
      '"timed":{"components/board":{"new Date()":2,"Date.now()":1}}',
    );
  });

  it('reports the personal views’ counts beside what it follows, where they moved, and not where they did not', () => {
    const counts = { personalAnswers: 0, personalViews: 0 };
    const { diagnostics, info, pass } = reporting(60_000, { personal: () => ({ ...counts }) });

    diagnostics.report();

    expect(info).not.toHaveBeenCalled();

    counts.personalAnswers = 3;
    counts.personalViews = 1;
    diagnostics.report();

    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.lastCall?.[0]).toContain('"personal":{"personalAnswers":3,"personalViews":1}');

    pass(60_000);
    diagnostics.report();

    expect(info).toHaveBeenCalledTimes(1);
  });

  it('writes a report asked for outside the queue a turn of the event loop on, kept by the host', async () => {
    const kept: Promise<unknown>[] = [];
    const { diagnostics, info } = reporting(60_000, {
      keep: (work) => {
        kept.push(work);
      },
      personal: () => ({ personalAnswers: 1 }),
    });

    diagnostics.outside();

    // Not on the answer's way: after it.
    expect(info).not.toHaveBeenCalled();
    expect(kept).toHaveLength(1);

    await Promise.all(kept);

    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.lastCall?.[0]).toContain('"personal":{"personalAnswers":1}');
  });

  it('asks for no report outside the queue within its interval, one at a time, and none unless asked for', () => {
    const kept: Promise<unknown>[] = [];
    const keep = (work: Promise<unknown>): void => {
      kept.push(work);
    };
    const { diagnostics, pass } = reporting(60_000, { keep });
    const off = reporting(undefined, { keep }).diagnostics;
    diagnostics.read([{ table: 'tasks', where: {} }]);
    diagnostics.report();

    diagnostics.outside();
    off.outside();

    expect(kept).toHaveLength(0);

    pass(60_000);
    diagnostics.outside();
    diagnostics.outside();

    expect(kept).toHaveLength(1);
  });

  it('asks for a report outside the queue whatever the host’s keep does, and again once next due', async () => {
    const counts = { personalAnswers: 1 };
    const { diagnostics, info, pass } = reporting(60_000, {
      keep: () => {
        throw new Error('The host keeps nothing.');
      },
      personal: () => ({ ...counts }),
    });

    expect(() => {
      diagnostics.outside();
    }).not.toThrow();

    await nextTurn();
    await nextTurn();

    expect(info).toHaveBeenCalledTimes(1);

    pass(60_000);
    counts.personalAnswers = 2;

    expect(() => {
      diagnostics.outside();
    }).not.toThrow();

    await nextTurn();
    await nextTurn();

    expect(info).toHaveBeenCalledTimes(2);
    expect(info.mock.lastCall?.[0]).toContain('"personal":{"personalAnswers":2}');
  });

  it('leaves a report asked for outside the queue to the call under way, whose end writes it', async () => {
    let busy = true;
    const { diagnostics, info } = reporting(60_000, {
      busy: () => busy,
      personal: () => ({ personalAnswers: 1 }),
    });

    diagnostics.outside();
    await nextTurn();
    await nextTurn();

    expect(info).not.toHaveBeenCalled();

    busy = false;
    diagnostics.report();

    expect(info).toHaveBeenCalledTimes(1);
  });

  describe('a render', () => {
    let render: Awaited<ReturnType<typeof engineOf>>['render'];
    let info: ReturnType<typeof reporting>['info'];

    // Database startup and capture installation have their own setup lifecycle.
    beforeEach(async () => {
      info = vi.spyOn(console, 'info').mockImplementation(() => {
        // Asserted below, kept out of the output.
      });
      const setup = await openedWith(schema, DDL);
      ({ render } = await engineOf(
        setup,
        async (_props, $) => {
          await setup.orm.select().from(tasks).where(eq(tasks.id, 't1'));
          await setup.orm.select().from(tasks);
          return $.h('p', null, 'read');
        },
        {},
        { diagnosticsEveryMs: 60_000 },
      ));
    });

    it('writes no report in a render, of a read by rows its next statement reads whole', async () => {
      await render();

      expect(info).toHaveBeenCalledTimes(1);
      expect(info.mock.lastCall?.[0]).toContain('"keyed":1,"whole":1');
    });
  });
});
