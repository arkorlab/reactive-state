import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { Database } from '../src/authority/database.ts';
import { Dependencies } from '../src/authority/dependencies.ts';
import type { AuthorityEngine } from '../src/authority/engine.ts';
import { rootKeyOf } from '../src/authority/frames.ts';
import { type Core, type Later, metricsAtStart, type Session } from '../src/authority/model.ts';
import { nodeSql } from '../src/authority/node-sql.ts';
import { NoticeCounts } from '../src/authority/notice-counts.ts';
import type { Entry } from '../src/authority/personal-entry.ts';
import {
  LettingGo,
  listenedOf,
  type Notice,
  PersonalNotices,
} from '../src/authority/personal-notices.ts';
import { PersonalStore } from '../src/authority/personal-store.ts';
import { PersonalViews } from '../src/authority/personal-views.ts';
import type { SqlDriver } from '../src/authority/sql.ts';
import type { Root, View } from '../src/authority/views.ts';
import {
  type ComponentProgram,
  type KeptFence,
  PROTOCOL_VERSION,
  type RenderResult,
} from '../src/program.ts';
import { heard } from './support/notices.ts';
import {
  asserted,
  BUILD,
  counted,
  gate,
  gated,
  guarded,
  moduleState,
  note,
  numbered,
  type Opened,
  openedOf,
  refusing,
  shifting,
  shown,
  START,
  tally,
  unnoted,
} from './support/personal-views.ts';

/**
 * The notices of a user's views (`personal-notices.ts`): where an evaluation by this build of a
 * view the authority keeps shows otherwise than the view did — the pump's behind a mark or a check,
 * an event stream's render taken as the view, a kept render's in its turn — or lets the view go —
 * the root refused it, the user was expired as it ran — each open stream of the user's is told: of
 * this life of the authority, the user's count of notices in it, the database's revision, the key of
 * the root's frames for the stream's session, and the view's digest, `''` where nothing is kept.
 * Whenever a view this build evaluated stops being kept, for any reason — the bounds, the budget,
 * the seven days, its third fault, a view that may be kept no more — its user is told `''`, once:
 * the root is covered no more, and its next evaluation is a first one. No notice is told of a
 * view's first evaluation, a new build's view, one evaluated alike, nor to another user. A stream
 * that registers is told the user's last count as it opens, and a count never goes back, past
 * 10,000 users too.
 */

const NOTE_A = { id: 'a' };
const DAY = 86_400_000;
/** The pump's period: the least from one evaluation's start to the next. */
const PERIOD_MS = 50;
/**
 * Two assertions of one key of Alice's — one session's id — that the application's server made at
 * two times: one expiring a second on, one an hour on.
 */
const EARLIER = asserted('alice', 'k-alice', START + 1000);
const LATER = asserted('alice', 'k-alice', START + 3_600_000);
/** The fence the suite's kept renders present (`openedOf`), and another. */
const KEPT_FENCE: KeptFence = { fence: 'kept-fence' };
const OTHER_FENCE: KeptFence = { fence: 'fence-two' };

/** A file for an authority's database, removed as the test ends. */
async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'personal-views-notices-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.sqlite');
}

/** Moves `opened`'s pump on until nothing is due. */
async function pumped(opened: Opened): Promise<void> {
  for (let turn = 0; turn < 200 && opened.timers.delays().length > 0; turn += 1) {
    await opened.elapse(PERIOD_MS);
  }
}

/** A render of `root` for `session` that presents `kept`: a fence, or `true` of none. */
async function presenting(
  engine: AuthorityEngine,
  session: unknown,
  root: ComponentProgram,
  kept: KeptFence | true,
): Promise<RenderResult> {
  return engine.render(session, { build: BUILD, component: root.component, kept, props: {} });
}

/** What the module keeps put back as the test ends. */
function moduleStateKept(): void {
  moduleState.value = 'one';
  onTestFinished(() => {
    moduleState.value = 'one';
  });
}

/** Keeps what the authority tells of a render's fault out of the test's output. */
function quietLog(): void {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {
    /* The test asserts the fault by what is counted. */
  });
  onTestFinished(() => {
    errors.mockRestore();
  });
}

describe('a notice of a user’s changed view', () => {
  it('is told once of a view the pump evaluated otherwise behind a commit, by the key of the session’s frame and the next answer’s digest', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    await operate(asserted('bob'), 'write', 'a', 'A2');
    const before = await stats();

    await elapse(10);
    const after = await stats();
    const next = await kept(alice, note, NOTE_A);

    expect(listened.opened).toStrictEqual({
      life: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
      ),
      revision: first.frame.revision,
      changed: 0,
      seq: 0,
    });
    expect(listened.notices).toStrictEqual([
      {
        digest: next.frame.digest,
        life: listened.opened.life,
        revision: engine.revision(),
        rootKey: first.frame.rootKey,
        changed: 1,
        seq: 1,
      },
    ]);
    expect(next.frame.digest).not.toBe(first.frame.digest);
    expect(counted(before, after, ['personalNoticed', 'personalPumped'])).toStrictEqual({
      personalNoticed: 1,
      personalPumped: 1,
    });
  });

  it('leaves the kept render after it answered with no evaluation (pin)', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    const before = await stats();

    const answered = await kept(alice, note, NOTE_A);
    const after = await stats();

    expect(listened.notices).toHaveLength(1);
    expect(shown(answered)).toContain('alice: A2');
    expect(counted(before, after, ['evaluations', 'personalAnswers', 'renders'])).toStrictEqual({
      evaluations: 0,
      personalAnswers: 1,
      renders: 0,
    });
  });

  it('is told of nothing evaluated alike, behind an expiry', async () => {
    const { elapse, engine, kept, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    engine.expireKept({ user: 'alice' });
    const before = await stats();

    await elapse(10);
    const after = await stats();

    expect(counted(before, after, ['personalNoticed', 'personalPumped'])).toStrictEqual({
      personalNoticed: 0,
      personalPumped: 1,
    });
    expect(listened.notices).toStrictEqual([]);
  });

  it('is told to each session of the user by its own key, and to no other user', async () => {
    const opened = await openedOf();
    const { engine, kept, operate } = opened;
    const alice = asserted();
    const again = asserted('alice', 'k-alice-again');
    const bob = asserted('bob');
    const first = await kept(alice, note, NOTE_A);
    const second = await kept(again, note, NOTE_A);
    const bobs = await kept(bob, note, NOTE_A);
    const toAlice = heard(engine, alice);
    const toAgain = heard(engine, again);
    const toBob = heard(engine, bob);

    await operate(bob, 'write', 'a', 'A2');
    await pumped(opened);
    const next = await kept(alice, note, NOTE_A);
    const bobsNext = await kept(bob, note, NOTE_A);

    expect(first.frame.rootKey).not.toBe(second.frame.rootKey);
    expect(toAlice.notices).toStrictEqual([
      expect.objectContaining({ digest: next.frame.digest, rootKey: first.frame.rootKey, seq: 1 }),
    ]);
    expect(toAgain.notices).toStrictEqual([
      expect.objectContaining({ digest: next.frame.digest, rootKey: second.frame.rootKey, seq: 1 }),
    ]);
    expect(toBob.notices).toStrictEqual([
      expect.objectContaining({
        digest: bobsNext.frame.digest,
        rootKey: bobs.frame.rootKey,
        seq: 1,
      }),
    ]);
  });
});

describe('the places a notice is told of', () => {
  it('is told of a check behind an answer that shows otherwise, though nothing marked the view', async () => {
    moduleStateKept();
    const { advance, elapse, engine, kept, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, unnoted);
    const listened = heard(engine, alice);
    moduleState.value = 'two';
    advance(21_000);
    await kept(alice, unnoted);

    await elapse(0);
    const checked = await stats();
    const next = await kept(alice, unnoted);

    expect(checked.personalUnannounced).toBe(1);
    expect(shown(next)).toContain('A two');
    expect(listened.notices).toStrictEqual([
      {
        digest: next.frame.digest,
        life: listened.opened.life,
        revision: first.frame.revision,
        rootKey: first.frame.rootKey,
        changed: 1,
        seq: 1,
      },
    ]);
  });

  it('is told of an event stream’s render taken as the view after a commit, and the pump tells nothing more', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    // As the stream opens.
    await engine.watch(alice, first.frame.subscription);
    const listened = heard(engine, alice);
    await operate(alice, 'write', 'a', 'A2');

    const watched = await engine.watch(alice, first.frame.subscription);
    const adopted = [...listened.notices];
    await elapse(10);

    expect(adopted).toStrictEqual([
      {
        digest: watched.digest,
        life: listened.opened.life,
        revision: watched.revision,
        rootKey: first.frame.rootKey,
        changed: 1,
        seq: 1,
      },
    ]);
    expect(listened.notices).toStrictEqual(adopted);
  });

  it('is told of a dirty view a kept render evaluated in its turn, before the pump', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    await operate(asserted('bob'), 'write', 'a', 'A2');

    const evaluated = await kept(alice, note, NOTE_A);
    await elapse(10);

    expect(shown(evaluated)).toContain('alice: A2');
    expect(listened.notices).toStrictEqual([
      {
        digest: evaluated.frame.digest,
        life: listened.opened.life,
        revision: evaluated.frame.revision,
        rootKey: first.frame.rootKey,
        changed: 1,
        seq: 1,
      },
    ]);
  });

  it.each([
    { id: 'past the day', after: DAY, kept: KEPT_FENCE },
    { id: 'presented another fence', after: 0, kept: OTHER_FENCE },
    { id: 'of no fence, past 30 s', after: 30_000, kept: true },
  ] as const)(
    'is told of a ready view a kept render evaluated in its turn, $id, that shows otherwise',
    async ({ after, kept }) => {
      moduleStateKept();
      const { advance, engine } = await openedOf();
      const alice = asserted('alice', 'k-alice', START + 2 * DAY);
      const first = await presenting(engine, alice, unnoted, kept === true ? true : KEPT_FENCE);
      const listened = heard(engine, alice);
      moduleState.value = 'two';
      advance(after);

      const evaluated = await presenting(engine, alice, unnoted, kept);

      expect(shown(evaluated)).toContain('A two');
      expect(listened.notices).toStrictEqual([
        {
          digest: evaluated.frame.digest,
          life: listened.opened.life,
          revision: evaluated.frame.revision,
          rootKey: first.frame.rootKey,
          changed: 1,
          seq: 1,
        },
      ]);
    },
  );

  it('is told of a view the user may see no more, kept forbidden, by its digest', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    await operate(alice, 'grant', 'alice');
    const first = await kept(alice, guarded);
    const listened = heard(engine, alice);
    await operate(alice, 'revoke', 'alice');

    await elapse(10);
    const refused = await kept(alice, guarded);

    expect(refused.status).toBe('forbidden');
    expect(listened.notices).toStrictEqual([
      {
        digest: refused.frame.digest,
        life: listened.opened.life,
        revision: engine.revision(),
        rootKey: first.frame.rootKey,
        changed: 1,
        seq: 1,
      },
    ]);
  });

  it('is told with no digest of a view the root refused as the pump evaluated it', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, refusing);
    const listened = heard(engine, alice);
    await operate(alice, 'write', 'a', 'refuse');

    await elapse(10);
    const after = await stats();

    expect(after.personalViews).toBe(0);
    expect(listened.notices).toStrictEqual([
      {
        digest: '',
        life: listened.opened.life,
        revision: engine.revision(),
        rootKey: first.frame.rootKey,
        changed: 0,
        seq: 1,
      },
    ]);
  });

  it('is told with no digest of a view the root refused as a kept render evaluated it in its turn', async () => {
    const { engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, refusing);
    const listened = heard(engine, alice);
    await operate(alice, 'write', 'a', 'refuse');

    await expect(kept(alice, refusing)).rejects.toMatchObject({ code: 'NOTE_REFUSED' });

    const after = await stats();

    expect(after.personalViews).toBe(0);
    expect(listened.notices).toStrictEqual([
      {
        digest: '',
        life: listened.opened.life,
        revision: engine.revision(),
        rootKey: first.frame.rootKey,
        changed: 0,
        seq: 1,
      },
    ]);
  });

  it('is told with no digest of a view whose user was expired as a kept render evaluated it', async () => {
    onTestFinished(() => {
      gate.open();
    });
    const { engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, gated);
    await operate(asserted('bob'), 'write', 'g', 'G2');
    const listened = heard(engine, alice);
    const reached = gate.reached;
    gate.close();
    const asked = kept(alice, gated);
    await vi.waitFor(() => {
      expect(gate.reached).toBe(reached + 1);
    });

    engine.expireKept({ user: 'alice' });
    gate.open();
    const answered = await asked;
    const after = await stats();

    expect(shown(answered)).toContain('alice: G2');
    expect(after.personalViews).toBe(0);
    expect(listened.notices).toStrictEqual([
      {
        digest: '',
        life: listened.opened.life,
        revision: engine.revision(),
        rootKey: first.frame.rootKey,
        changed: 0,
        seq: 1,
      },
    ]);
  });
});

/**
 * A root of no read that reads the clock where what the module keeps says `clock`, and shows the
 * same either way: a view kept until an evaluation reads the clock, which keeps it no more.
 */
const timedAlike: ComponentProgram = {
  buildId: BUILD,
  component: 'components/timed-alike',
  evaluate: (_props, $) =>
    $.h('p', null, moduleState.value === 'clock' && Date.now() < 0 ? 'never' : 'alike'),
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

/** `sql`, of which a write of a statement `failing` holds a pattern of is refused, as storage may. */
function refusingSql(sql: SqlDriver): { readonly driver: SqlDriver; readonly failing: RegExp[] } {
  const failing: RegExp[] = [];
  const driver: SqlDriver = {
    all: (query, ...parameters) => sql.all(query, ...parameters),
    close: () => {
      sql.close();
    },
    get: (query, ...parameters) => sql.get(query, ...parameters),
    run: (query, ...parameters) => {
      if (failing.some((pattern) => pattern.test(query))) {
        throw new Error('The storage refused the write.');
      }
      sql.run(query, ...parameters);
    },
    transaction: (body) => sql.transaction(body),
  };
  return { driver, failing };
}

/**
 * A view of `text` that read 150 notes, by a query of each id, of eight characters: wide enough
 * that three of them are past what the row's registry may hold.
 */
function wideViewOf(text: string): View {
  const dependencies = new Dependencies();
  for (let index = 0; index < 150; index += 1) {
    dependencies.query('notes', { id: `n${String(index).padStart(7, '0')}` });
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

describe('streams of one key under assertions of their own', () => {
  it.each([
    { id: 'the earlier registered first', order: [EARLIER, LATER] },
    { id: 'the later registered first', order: [LATER, EARLIER] },
  ] as const)(
    'judges each by its own assertion: the stream of the later told, of the expired one not — $id',
    async ({ order }) => {
      const { advance, elapse, engine, kept, operate } = await openedOf();
      await kept(LATER, note, NOTE_A);
      const listened = order.map((session) => heard(engine, session));
      const toEarlier = listened[order.indexOf(EARLIER)];
      const toLater = listened[order.indexOf(LATER)];
      advance(1000);

      await operate(asserted('bob'), 'write', 'a', 'A2');
      await elapse(10);
      // A second change: the stream of the later assertion is told again, registered still.
      await operate(asserted('bob'), 'write', 'a', 'A3');
      await elapse(PERIOD_MS);

      expect(toEarlier?.notices).toStrictEqual([]);
      expect(toLater?.notices.map((notice) => notice.seq)).toStrictEqual([1, 2]);
    },
  );

  it('asks each stream’s own assertion whether it lasts, as an owed notice is paid (pin)', async () => {
    const { advance, engine } = await openedOf();
    const listener = vi.fn();
    const ofEarlier = listenedOf(engine, EARLIER, listener);
    const ofLater = listenedOf(engine, LATER, listener);
    onTestFinished(() => {
      ofEarlier?.stop();
      ofLater?.stop();
    });

    advance(1000);

    // The bare notice each opens with, paid: let go of where the assertion lasts no more.
    expect({
      earlier: ofEarlier?.pay(ofEarlier.opened),
      later: ofLater?.pay(ofLater.opened),
    }).toStrictEqual({
      earlier: { kind: 'drop' },
      later: { kind: 'say', notice: ofLater?.opened },
    });
  });
});

describe('a view let go of', () => {
  it("tells `''` of a view the bounds let go of, and its digest at the first keep of the root after, once", async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    const ofA = (): readonly Notice[] =>
      listened.notices.filter((notice) => notice.rootKey === first.frame.rootKey);

    // 64 views more of the user's, of roots that read nothing: the one used longest ago goes.
    for (let n = 0; n < 64; n += 1) {
      await kept(alice, numbered, { n });
    }
    const evicted = ofA();
    await operate(asserted('bob'), 'write', 'a', 'A2');
    // Kept anew by a kept render: the root is covered again, of this digest.
    const again = await kept(alice, note, NOTE_A);
    const keptAgain = ofA();
    // Answered of what is kept, as a link's prefetch again would be: nothing more.
    await kept(alice, note, NOTE_A);
    const twice = ofA();
    // Covered again: a later commit that changes it is told.
    await operate(asserted('bob'), 'write', 'a', 'A3');
    await elapse(10);
    const changed = await kept(alice, note, NOTE_A);
    const after = await stats();

    const told = { life: listened.opened.life, rootKey: first.frame.rootKey };

    expect(evicted).toStrictEqual([
      { ...told, changed: 0, digest: '', revision: first.frame.revision, seq: 1 },
    ]);
    expect(shown(again)).toContain('alice: A2');
    // Its view, kept again, is the 65th, which lets go of the one used longest ago since: that one
    // is told `''` after, as the section that let it go is over.
    expect(keptAgain).toStrictEqual([
      ...evicted,
      { ...told, changed: 0, digest: again.frame.digest, revision: again.frame.revision, seq: 2 },
    ]);
    expect(twice).toStrictEqual(keptAgain);
    expect(ofA()).toStrictEqual([
      ...keptAgain,
      {
        ...told,
        changed: 1,
        digest: changed.frame.digest,
        revision: changed.frame.revision,
        seq: 4,
      },
    ]);
    expect(after.personalNoticed).toBe(4);
  });

  it("tells `''` of a view its third fault let go of, though a commit changed what it read", async () => {
    quietLog();
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, shifting);
    const listened = heard(engine, alice);
    await operate(alice, 'write', 'f', 'fault');

    await elapse(10);
    await elapse(1000);
    await elapse(4000);
    const after = await stats();

    expect({ faults: after.personalFaults, views: after.personalViews }).toStrictEqual({
      faults: 3,
      views: 0,
    });
    expect(listened.notices).toStrictEqual([
      {
        digest: '',
        life: listened.opened.life,
        revision: engine.revision(),
        rootKey: first.frame.rootKey,
        changed: 0,
        seq: 1,
      },
    ]);
  });

  it("tells `''` of a view the seven days unused let go of", async () => {
    const { advance, engine, kept, stats } = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 8 * DAY);
    const first = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    advance(7 * DAY + 3_600_000);

    // A kept render's write after its answer lets go of the views unused for seven days.
    await kept(alice, tally, { n: 1 });
    const after = await stats();

    expect(after.personalViews).toBe(1);
    expect(listened.notices).toStrictEqual([
      {
        digest: '',
        life: listened.opened.life,
        revision: first.frame.revision,
        rootKey: first.frame.rootKey,
        changed: 0,
        seq: 1,
      },
    ]);
  });

  it("tells `''` of a view an evaluation that came to read the clock let go of, though it shows alike", async () => {
    moduleStateKept();
    const { advance, elapse, engine, kept, stats } = await openedOf({ programs: [timedAlike] });
    const alice = asserted();
    const first = await kept(alice, timedAlike);
    const listened = heard(engine, alice);
    moduleState.value = 'clock';
    advance(21_000);
    // Answered of what is kept, the check asked for behind it.
    await kept(alice, timedAlike);

    await elapse(0);
    const after = await stats();

    expect({ verified: after.personalVerified, views: after.personalViews }).toStrictEqual({
      verified: 1,
      views: 0,
    });
    expect(listened.notices).toStrictEqual([
      {
        digest: '',
        life: listened.opened.life,
        revision: first.frame.revision,
        rootKey: first.frame.rootKey,
        changed: 0,
        seq: 1,
      },
    ]);
  });

  it("tells `''` of a refused root whose view the storage would not let go of: it stays, answered no more", async () => {
    quietLog();
    const { driver, failing } = refusingSql(nodeSql(':memory:'));
    const { engine, kept, operate, stats } = await openedOf({ sql: driver });
    const alice = asserted();
    const first = await kept(alice, refusing);
    const listened = heard(engine, alice);
    await operate(alice, 'write', 'a', 'refuse');
    failing.push(/DELETE FROM personal_views/u);

    await expect(kept(alice, refusing)).rejects.toMatchObject({ code: 'NOTE_REFUSED' });

    const after = await stats();

    expect(after.personalViews).toBe(1);
    expect(listened.notices).toStrictEqual([
      {
        digest: '',
        life: listened.opened.life,
        revision: engine.revision(),
        rootKey: first.frame.rootKey,
        changed: 0,
        seq: 1,
      },
    ]);
  });

  it("tells `''` once of a view an evaluation that came to read the clock made unkeepable, where the storage would not let its row go, and its digest as it is kept again", async () => {
    quietLog();
    moduleStateKept();
    const { driver, failing } = refusingSql(nodeSql(':memory:'));
    const { advance, elapse, engine, kept } = await openedOf({
      programs: [timedAlike],
      sql: driver,
    });
    const alice = asserted('alice', 'k-alice', START + DAY);
    const first = await kept(alice, timedAlike);
    const listened = heard(engine, alice);
    failing.push(/DELETE FROM personal_views/u);
    moduleState.value = 'clock';
    advance(21_000);
    // Answered of what is kept, the check asked for behind it, which reads the clock.
    await kept(alice, timedAlike);
    await elapse(0);
    const once = [...listened.notices];

    // Past the memo's 30 s of the first rendering: its next use evaluates it in its turn, of the
    // clock still — let go of again, refused again.
    advance(10_000);
    await kept(alice, timedAlike);
    const again = [...listened.notices];
    // Past the memo's 30 s of that rendering too: evaluated again, of no clock, and kept.
    moduleState.value = 'one';
    advance(31_000);
    const keptAgain = await kept(alice, timedAlike);

    const told = {
      life: listened.opened.life,
      revision: first.frame.revision,
      rootKey: first.frame.rootKey,
    };

    expect(once).toStrictEqual([{ ...told, changed: 0, digest: '', seq: 1 }]);
    expect(again).toStrictEqual(once);
    // Kept again, of the digest it showed before the `''`: told all the same.
    expect(listened.notices).toStrictEqual([
      ...once,
      { ...told, changed: 0, digest: keptAgain.frame.digest, seq: 2 },
    ]);
  });

  it("tells `''` once of a view the bounds let go of where the storage would not let its row go", async () => {
    quietLog();
    const { driver, failing } = refusingSql(nodeSql(':memory:'));
    const { engine, kept } = await openedOf({ sql: driver });
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    failing.push(/DELETE FROM personal_views/u);
    const ofA = (): readonly Notice[] =>
      listened.notices.filter((notice) => notice.rootKey === first.frame.rootKey);

    // 64 views more of the user's: the one used longest ago is let go of, its row refused.
    for (let n = 0; n < 64; n += 1) {
      await kept(alice, tally, { n });
    }
    const once = ofA();
    // One view more: the bounds ask again of the view still in place, whose row will not go.
    await kept(alice, tally, { n: 64 });

    expect(once).toStrictEqual([
      {
        digest: '',
        life: listened.opened.life,
        revision: first.frame.revision,
        rootKey: first.frame.rootKey,
        changed: 0,
        seq: 1,
      },
    ]);
    expect(ofA()).toStrictEqual(once);
  });

  it("tells nothing at the keep of a root whose `''` the memory let go of past 10,000 keys", () => {
    const notices = new PersonalNotices(coreOf());
    const root: Root = { component: note.component, props: NOTE_A };
    const of = (key: string): Entry =>
      ({ digest: `digest:${key}`, key, rendered: START, root, user: 'alice' }) as unknown as Entry;
    const told: Notice[] = [];
    notices.listen(sessionOf('alice'), (bare, named) => {
      told.push(named?.() ?? bare);
    });
    for (let key = 0; key <= 10_000; key += 1) {
      notices.unanswered(of(`k${String(key)}`));
    }
    const ofLetGo = told.length;

    // `k0`, told longest ago, was let go of from the memory; `k10000` is held still.
    notices.keptAnew(of('k0'));
    notices.keptAnew(of('k10000'));
    notices.keptAnew(of('k10000'));

    expect(told.slice(ofLetGo).map((notice) => notice.digest)).toStrictEqual(['digest:k10000']);
  });

  it('tells nothing of what is let go of before the registry has read its rows, nor of a view no evaluation of this build showed', async () => {
    const notices = new PersonalNotices(coreOf());
    const held = new Map<string, Entry>();
    const letting = new LettingGo(notices, (key) => held.get(key));
    const root: Root = { component: note.component, props: NOTE_A };
    const of = (key: string, rendered: number): Entry =>
      ({ key, rendered, root, user: 'alice' }) as unknown as Entry;
    const told: Notice[] = [];
    notices.listen(sessionOf('alice'), (notice) => {
      told.push(notice);
    });
    const letGo = async (entry: Entry): Promise<number> => {
      held.set(entry.key, entry);
      letting.settled(entry.key);
      held.delete(entry.key);
      await Promise.resolve();
      return told.length;
    };

    const asItReads = await letGo(of('read', START));
    letting.started();
    const taken = await letGo(of('taken', 0));
    const evaluated = await letGo(of('evaluated', START));

    expect({ asItReads, evaluated, taken }).toStrictEqual({ asItReads: 0, evaluated: 1, taken: 0 });
  });

  it("tells `''` of a view the byte budget let go of, once what let it go is over", async () => {
    const sql = nodeSql(':memory:');
    onTestFinished(() => {
      sql.close();
    });
    // The authority's tables, which the registry's store writes.
    const db = new Database(sql);
    const core = coreOf();
    const notices = new PersonalNotices(core);
    const found: { views?: PersonalViews } = {};
    const letting = new LettingGo(notices, (key) => found.views?.byKey(key));
    // Each view's reads take about 2,600 characters of JSON, some 22 KiB counted: two fit.
    const views = new PersonalViews({
      buildId: BUILD,
      clock: () => START,
      external: new Set(),
      heldBytes: 65_536,
      listener: {
        dirtied: vi.fn(),
        followed: vi.fn(),
        settled: (key) => {
          letting.settled(key);
        },
        unkept: (key) => {
          letting.unkept(key);
        },
        warm: vi.fn(),
      },
      metrics: metricsAtStart(),
      report: vi.fn(),
      revision: () => db.revision(),
      store: new PersonalStore(sql),
    });
    found.views = views;
    views.load();
    letting.started();
    const alice = sessionOf('alice');
    const told: Notice[] = [];
    notices.listen(alice, (bare, named) => {
      told.push(named?.() ?? bare);
    });
    const record = (root: Root, view: View): void => {
      const later: Later = vi.fn();
      views.record(alice, root, view, { fence: '', later, rendered: START });
    };
    const one: Root = { component: note.component, props: { id: 'one' } };

    record(one, wideViewOf('one'));
    record({ component: note.component, props: { id: 'two' } }, wideViewOf('two'));
    record({ component: note.component, props: { id: 'three' } }, wideViewOf('three'));
    const within = [...told];
    await Promise.resolve();

    expect({ views: views.size, within }).toStrictEqual({ views: 2, within: [] });
    expect(told).toStrictEqual([
      {
        digest: '',
        life: expect.any(String),
        revision: 7,
        rootKey: rootKeyOf(core, alice, one),
        changed: 0,
        seq: 1,
      },
    ]);
  });
});

describe('what tells no notice', () => {
  it('tells none of a view’s first evaluation', async () => {
    const { engine, kept, stats } = await openedOf();
    const alice = asserted();
    const listened = heard(engine, alice);

    await kept(alice, note, NOTE_A);
    const after = await stats();

    expect({ noticed: after.personalNoticed, told: listened.notices }).toStrictEqual({
      noticed: 0,
      told: [],
    });
  });

  it('tells none of a new build’s view, though its evaluation shows otherwise than the last build’s', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const alice = asserted('alice', 'k-alice', START + DAY);
    const first = await openedOf({ filename }, clock);
    await first.kept(alice, note, NOTE_A);
    await first.engine.close();

    const second = await openedOf({ filename }, clock, 'b_personal_next');
    const listened = heard(second.engine, alice);
    await second.operate(asserted('bob', 'k-bob', START + DAY), 'write', 'a', 'A2');
    await pumped(second);
    const after = await second.stats();
    const answered = await second.kept(alice, note, NOTE_A);

    expect(after.personalPumped).toBe(1);
    expect(shown(answered)).toContain('alice: A2');
    expect({ noticed: after.personalNoticed, told: listened.notices }).toStrictEqual({
      noticed: 0,
      told: [],
    });
  });

  it('registers no listener of a demo session, a visitor of none, an ended session, or an engine no constructor opened', async () => {
    const demo = await openedOf({ sessions: 'demo' });
    const { sessionId } = await demo.engine.login('alice');
    const { engine } = await openedOf();
    await engine.endSession('k-ended');
    const listener = vi.fn<(notice: Notice) => void>();
    const standIn = { revision: () => 0 } as unknown as AuthorityEngine;

    expect([
      listenedOf(demo.engine, sessionId, listener),
      listenedOf(engine, undefined, listener),
      listenedOf(engine, '', listener),
      listenedOf(engine, asserted('alice', 'k-ended'), listener),
      listenedOf(engine, asserted('alice', 'k-past', START), listener),
      listenedOf(standIn, asserted(), listener),
    ]).toStrictEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });
});

/**
 * Where a frame answered before `told` stood against it, and the frame answered after it: what a
 * page tells its copies by — one from before has a lower revision, or the same and another digest;
 * one from after has the notice's digest, at its revision or later.
 */
function besideNotice(
  told: Notice | undefined,
  before: RenderResult,
  after: RenderResult,
): { readonly before: string; readonly after: string } {
  const revision = told?.revision ?? NaN;
  const sameRevision = before.frame.revision === revision;
  const earlier = before.frame.revision < revision;
  return {
    after:
      after.frame.digest === told?.digest && after.frame.revision >= revision
        ? 'of its digest'
        : 'otherwise',
    before:
      earlier || (sameRevision && before.frame.digest !== told?.digest) ? 'outdated' : 'shown',
  };
}

describe('a stream whose session lasts no more', () => {
  it('is told nothing once the application’s server ended its session, while another session of the user’s is, and the count moves all the same', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const ending = asserted('alice', 'k-ending');
    const staying = asserted('alice', 'k-staying');
    await kept(staying, note, NOTE_A);
    const toEnding = heard(engine, ending);
    const toStaying = heard(engine, staying);
    await engine.endSession('k-ending');

    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    const after = await stats();
    // A page that signs in again, and opens a stream.
    const again = heard(engine, asserted('alice', 'k-again'));

    expect(toEnding.notices).toStrictEqual([]);
    expect(toStaying.notices.map((notice) => notice.seq)).toStrictEqual([1]);
    expect({ noticed: after.personalNoticed, opened: again.opened.seq }).toStrictEqual({
      noticed: 1,
      opened: 1,
    });
  });

  it('is told nothing once its session’s expiry passed by the authority’s clock, while another session of the user’s is', async () => {
    const { advance, elapse, engine, kept, operate, stats } = await openedOf();
    const brief = asserted('alice', 'k-brief', START + 1000);
    const lasting = asserted('alice', 'k-lasting', START + 3_600_000);
    await kept(lasting, note, NOTE_A);
    const toBrief = heard(engine, brief);
    const toLasting = heard(engine, lasting);
    advance(1000);

    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    const after = await stats();

    expect(toBrief.notices).toStrictEqual([]);
    expect(toLasting.notices.map((notice) => notice.seq)).toStrictEqual([1]);
    expect(after.personalNoticed).toBe(1);
  });
});

describe('what a frame answered beside a notice shows', () => {
  it('is outdated where it was answered before a commit’s mark’s notice, and of its digest after it', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    const before = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);

    const after = await kept(alice, note, NOTE_A);

    expect(listened.notices).toHaveLength(1);
    expect(besideNotice(listened.notices[0], before, after)).toStrictEqual({
      after: 'of its digest',
      before: 'outdated',
    });
  });

  it('is outdated where it was answered before a check’s notice, at its revision, and of its digest after it', async () => {
    moduleStateKept();
    const { advance, elapse, engine, kept } = await openedOf();
    const alice = asserted();
    await kept(alice, unnoted);
    const listened = heard(engine, alice);
    moduleState.value = 'two';
    advance(21_000);
    // Answered of what is kept, the check asked for behind it.
    const before = await kept(alice, unnoted);
    await elapse(0);

    const after = await kept(alice, unnoted);

    expect(listened.notices).toHaveLength(1);
    expect(listened.notices[0]?.revision).toBe(before.frame.revision);
    expect(besideNotice(listened.notices[0], before, after)).toStrictEqual({
      after: 'of its digest',
      before: 'outdated',
    });
  });
});

/** A session of `user`'s, as the authority resolves one the application's server asserted. */
function sessionOf(user: string): Session {
  return { expires: START + DAY, id: `app.k-${user}.${user}`, key: `k-${user}`, userId: user };
}

/** The core a registry of notices is made of, alone: its life, revision, secret, build and counts. */
function coreOf(): Core {
  return {
    boot: 'the-boot',
    // No key ended: every session lasts while its assertion does.
    db: { endedUntil: vi.fn(), revision: () => 7 },
    metrics: metricsAtStart(),
    noticeCounts: new NoticeCounts(),
    clock: () => START,
    report: vi.fn(),
    registry: { buildId: BUILD },
    secret: 'the-secret',
  } as unknown as Core;
}

/** A listener that is told nothing a test reads. */
function ignore(): void {
  // Told nothing.
}

/** What a core's secret and build were read: a session's tag reads the one, a root's key the other. */
interface Reads {
  secret: number;
  build: number;
}

/** The core of `coreOf`, whose secret and build count each read (`Reads`). */
function countingCore(): { readonly core: Core; readonly reads: Reads } {
  const reads: Reads = { build: 0, secret: 0 };
  const base = coreOf();
  const core = {
    ...base,
    registry: {
      get buildId(): string {
        reads.build += 1;
        return BUILD;
      },
    },
    get secret(): string {
      reads.secret += 1;
      return 'the-secret';
    },
  } as unknown as Core;
  return { core, reads };
}

describe('a registry of notices', () => {
  it('tells a listener that stopped nothing more, and opens the next at the user’s last count', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    const first = heard(engine, alice);
    await operate(alice, 'write', 'a', 'A2');
    await elapse(10);

    first.stop();
    await operate(alice, 'write', 'a', 'A3');
    // The pump's next evaluation, no sooner than its period after the last began.
    await elapse(PERIOD_MS);
    const after = await stats();
    const second = heard(engine, alice);

    expect(first.notices.map((notice) => notice.seq)).toStrictEqual([1]);
    expect(after.personalNoticed).toBe(2);
    expect(second.opened).toStrictEqual({
      changed: 2,
      life: first.opened.life,
      revision: engine.revision(),
      seq: 2,
    });
  });

  it('withholds a notice whose revision it could not read, throwing nothing, counting it, and saying the fault once: paid of the revision as it is paid', () => {
    const core = coreOf();
    const refused = { revision: false };
    const db = {
      endedUntil: vi.fn(),
      revision: (): number => {
        if (refused.revision) throw new Error('The storage refused the read.');
        return 9;
      },
    };
    const notices = new PersonalNotices({ ...core, db } as unknown as Core);
    const root = { component: note.component, props: NOTE_A };
    const handed: { readonly bare: Notice; readonly named: boolean }[] = [];
    const listened = notices.listen(sessionOf('alice'), (bare, named) => {
      handed.push({ bare, named: named !== undefined });
    });
    refused.revision = true;

    const telling = (): void => {
      notices.tell('alice', root, 'digest', true);
      notices.tell('alice', root, 'digest', true);
    };

    expect(telling).not.toThrow();

    refused.revision = false;
    const [, last] = handed;
    const paid = last === undefined ? undefined : listened.pay(last.bare);

    expect(
      handed.map(({ bare, named }) => {
        return {
          named,
          seq: bare.seq,
          unread: Number.isNaN(bare.revision),
        };
      }),
    ).toStrictEqual([
      { named: false, seq: 1, unread: true },
      { named: false, seq: 2, unread: true },
    ]);
    expect(paid).toStrictEqual({
      kind: 'say',
      notice: { changed: 2, life: listened.opened.life, revision: 9, seq: 2 },
    });
    expect({
      noticed: core.metrics.personalNoticed,
      reported: vi.mocked(core.report).mock.calls.length,
    }).toStrictEqual({ noticed: 2, reported: 1 });
  });

  it('withholds a notice from a stream whose session it could not verify, and keeps the stream: told the next', () => {
    const core = coreOf();
    const refused = { ended: false };
    const db = {
      endedUntil: (): number | undefined => {
        if (refused.ended) throw new Error('The storage refused the read.');
        return undefined;
      },
      revision: () => 7,
    };
    const notices = new PersonalNotices({ ...core, db } as unknown as Core);
    const root = { component: note.component, props: NOTE_A };
    const handed: boolean[] = [];
    notices.listen(sessionOf('alice'), (_bare, named) => {
      handed.push(named !== undefined);
    });

    refused.ended = true;
    const telling = (): void => {
      notices.tell('alice', root, 'digest', true);
    };

    expect(telling).not.toThrow();

    refused.ended = false;
    notices.tell('alice', root, 'digest', true);

    // Not let go of: withheld once, then told named.
    expect(handed).toStrictEqual([false, true]);
  });

  it('makes each listener’s session tag once, as it listens, and none at a notice', () => {
    const { core, reads } = countingCore();
    const notices = new PersonalNotices(core);
    const root = { component: note.component, props: NOTE_A };
    const users = ['alice', 'bob', 'carol'];
    for (const user of users) {
      notices.listen(sessionOf(user), (_bare, named) => {
        named?.();
      });
    }
    const listened = reads.secret;

    for (let each = 0; each < 10; each += 1) {
      for (const user of users) {
        notices.tell(user, root, 'digest', true);
      }
    }

    expect({ listened, told: reads.secret - listened }).toStrictEqual({ listened: 3, told: 0 });
  });

  it('makes no root’s key for a stream that takes the bare notice alone, and one a session for streams that take it named', () => {
    const { core, reads } = countingCore();
    const notices = new PersonalNotices(core);
    const root = { component: note.component, props: NOTE_A };
    const bare: Notice[] = [];
    const named: Notice[] = [];
    // A stream that is full owes its reader the bare notice alone.
    notices.listen(sessionOf('alice'), (notice) => {
      bare.push(notice);
    });
    notices.tell('alice', root, 'digest', true);
    const ofBare = reads.build;
    const again: Session = { ...sessionOf('alice'), id: 'app.k-again.alice', key: 'k-again' };
    for (let streams = 0; streams < 2; streams += 1) {
      notices.listen(again, (notice, of) => {
        named.push(of?.() ?? notice);
      });
    }

    notices.tell('alice', root, 'digest', true);

    expect({ named: reads.build - ofBare, ofBare }).toStrictEqual({ named: 1, ofBare: 0 });
    expect(bare.map((notice) => notice.rootKey)).toStrictEqual([undefined, undefined]);
    expect(named.map((notice) => notice.rootKey)).toStrictEqual([
      rootKeyOf(coreOf(), again, root),
      rootKeyOf(coreOf(), again, root),
    ]);
  });

  it('says a user’s own count alone past 10,000 users: one let go of counts anew under an id of its own', () => {
    const notices = new PersonalNotices(coreOf());
    const root = { component: note.component, props: NOTE_A };
    const first = notices.listen(sessionOf('alice'), ignore);
    first.stop();
    notices.tell('alice', root, 'digest', true);
    // A heavy user, told 500 times, and 10,000 others told once each: Alice's count goes.
    for (let each = 0; each < 500; each += 1) {
      notices.tell('heavy', root, 'digest', true);
    }
    for (let user = 0; user < 10_000; user += 1) {
      notices.tell(`u${String(user)}`, root, 'digest', true);
    }

    const reopened = notices.listen(sessionOf('alice'), ignore);

    // Never the heavy user's 500: Alice's count began anew, under another id.
    expect(reopened.opened.seq).toBe(0);
    expect(reopened.opened.life).not.toBe(first.opened.life);
  });

  it('gives two users’ counts ids of their own', () => {
    const notices = new PersonalNotices(coreOf());

    const alice = notices.listen(sessionOf('alice'), ignore);
    const bob = notices.listen(sessionOf('bob'), ignore);

    expect(alice.opened.life).not.toBe(bob.opened.life);
    expect([alice.opened.seq, bob.opened.seq]).toStrictEqual([0, 0]);
  });

  it('tells a user let go of and told again under another id, from one', () => {
    const notices = new PersonalNotices(coreOf());
    const root = { component: note.component, props: NOTE_A };
    const told: Notice[] = [];
    const listener = (notice: Notice): void => {
      told.push(notice);
    };
    const first = notices.listen(sessionOf('alice'), listener);
    notices.tell('alice', root, 'digest', true);
    // Her stream closes: her count may be let go of now, past 10,000 others.
    first.stop();
    for (let user = 0; user < 10_000; user += 1) {
      notices.tell(`u${String(user)}`, root, 'digest', true);
    }

    const second = notices.listen(sessionOf('alice'), listener);
    notices.tell('alice', root, 'digest', true);

    const [before, after] = told;

    expect({ life: before?.life, seq: before?.seq }).toStrictEqual({
      life: first.opened.life,
      seq: 1,
    });
    expect(second.opened).toMatchObject({ changed: 0, seq: 0 });
    expect(second.opened.life).not.toBe(first.opened.life);
    expect({ life: after?.life, seq: after?.seq }).toStrictEqual({
      life: second.opened.life,
      seq: 1,
    });
  });

  it('keeps the count of a user whose stream listens past 10,000 users’ frames, and lets go of one whose stream stopped', () => {
    const core = coreOf();
    const notices = new PersonalNotices(core);
    const alice = notices.listen(sessionOf('alice'), ignore);
    const bob = notices.listen(sessionOf('bob'), ignore);
    bob.stop();
    // The frames of 10,000 other users, each of whose count each makes or moves last.
    for (let user = 0; user < 10_000; user += 1) {
      core.noticeCounts.of(`u${String(user)}`);
    }

    const aliceAgain = notices.listen(sessionOf('alice'), ignore);
    const bobAgain = notices.listen(sessionOf('bob'), ignore);

    expect(aliceAgain.opened.life).toBe(alice.opened.life);
    expect(bobAgain.opened.life).not.toBe(bob.opened.life);
  });

  it('keeps the counts of the 10,000 users told or listened to last, and no more', () => {
    const notices = new PersonalNotices(coreOf());
    const root = { component: note.component, props: NOTE_A };
    const kept = notices.listen(sessionOf('first'), ignore);
    notices.tell('first', root, 'digest', true);
    for (let user = 0; user < 9999; user += 1) {
      notices.tell(`u${String(user)}`, root, 'digest', true);
    }
    notices.tell('first', root, 'digest', true);

    const again = notices.listen(sessionOf('first'), ignore);
    notices.tell('last', root, 'digest', true);
    const newcomer = notices.listen(sessionOf('newcomer'), ignore);

    // `first` was told again before the 10,001st user came: `u0` went, not `first`.
    expect({ life: again.opened.life, seq: again.opened.seq }).toStrictEqual({
      life: kept.opened.life,
      seq: 2,
    });
    expect(newcomer.opened.seq).toBe(0);
  });
});
