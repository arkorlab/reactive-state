import { describe, expect, it } from 'vitest';

import { frameOf } from '../src/authority/frames.ts';
import type { Core, Session } from '../src/authority/model.ts';
import { NoticeCounts } from '../src/authority/notice-counts.ts';
import type { Notice } from '../src/authority/personal-notices.ts';
import { sharedFrame } from '../src/authority/shared-render.ts';
import type { View } from '../src/authority/views.ts';
import type { RenderResult } from '../src/program.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { heard } from './support/notices.ts';
import {
  asserted,
  BUILD,
  note,
  numbered,
  openedOf,
  START,
  suspended,
} from './support/personal-views.ts';

/**
 * The user's count of notices a frame carries (`Frame.count`): a frame answered to a session of the
 * application's own carries its user's count as of the frame — the id of the count and the count, as
 * a notice says them — so that a page can tell that what it holds is behind what its first stream
 * says as it opens. A frame at a count reflects every notice told up to it: a kept render evaluated
 * in its turn carries the notice its own evaluation told. A demo session's frame carries none, nor a
 * visitor's of none, and no frame carries another user's count.
 */

const NOTE_A = { id: 'a' };
const NOTE_B = { id: 'b' };

/**
 * A count as a frame carries it: of the life `listened` opened with, at `seq`, of which `changed`
 * are notices a page calls for.
 */
function countOf(
  listened: { readonly opened: Notice },
  seq: number,
  changed: number,
): Record<string, unknown> {
  return { changed, life: listened.opened.life, seq };
}

/** Alice's 64 views of roots that read nothing: the bound of a user's views, full. */
async function atTheBound({ kept }: Awaited<ReturnType<typeof openedOf>>): Promise<void> {
  for (let n = 0; n < 64; n += 1) {
    await kept(asserted(), numbered, { n });
  }
}

describe('the count a frame carries', () => {
  it('is the user’s, of the id a stream of the user opens with, on a frame of an asserted session', async () => {
    const { engine, kept } = await openedOf();
    const alice = asserted();

    const first = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);

    expect(listened.opened.seq).toBe(0);
    expect(first.frame.count).toStrictEqual(countOf(listened, 0, 0));
  });

  it('is none on a demo session’s frame, nor on a visitor’s of none (pin)', async () => {
    const demo = await openedOf({ sessions: 'demo' });
    const { sessionId } = await demo.engine.login('alice');
    const { fresh, kept } = await openedOf();

    const demos = [await demo.kept(sessionId, note, NOTE_A), await demo.fresh(sessionId, note)];
    const visitors = [await kept(undefined, note, NOTE_A), await fresh(undefined, note, NOTE_A)];

    expect([...demos, ...visitors].map((each) => 'count' in each.frame)).toStrictEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('is never another user’s: of an id of its own, not moved by the other’s notices', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(bob, note, NOTE_A);
    const toBob = heard(engine, bob);
    await kept(alice, note, NOTE_B);
    const toAlice = heard(engine, alice);
    await operate(bob, 'write', 'a', 'A2');
    await elapse(10);

    const bobs = await kept(bob, note, NOTE_A);
    const alices = await kept(alice, note, NOTE_B);

    expect(toBob.notices.map((each) => each.seq)).toStrictEqual([1]);
    expect(toAlice.notices).toStrictEqual([]);
    expect(bobs.frame.count).toStrictEqual(countOf(toBob, 1, 1));
    expect(alices.frame.count).toStrictEqual(countOf(toAlice, 0, 0));
    expect(toAlice.opened.life).not.toBe(toBob.opened.life);
  });

  it('is past a notice told before it, of a kept answer, and as of a kept render’s own notice', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    const before = await stats();

    // Answered of what is kept, which the pump evaluated behind the commit and told of.
    const answered = await kept(alice, note, NOTE_A);
    const between = await stats();
    // Dirty, the pump not yet run: evaluated in its turn, which tells the user as it keeps it.
    await operate(asserted('bob'), 'write', 'a', 'A3');
    const evaluated = await kept(alice, note, NOTE_A);
    const after = await stats();

    expect(between.personalAnswers - before.personalAnswers).toBe(1);
    expect(after.personalRecorded - between.personalRecorded).toBe(1);
    expect(listened.notices.map((each) => each.seq)).toStrictEqual([1, 2]);
    expect(answered.frame.count).toStrictEqual(countOf(listened, 1, 1));
    expect(evaluated.frame.count).toStrictEqual(countOf(listened, 2, 2));
  });

  it('is as of its making: a notice told after leaves it as it was', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);

    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);

    expect(listened.notices.map((each) => each.seq)).toStrictEqual([1]);
    expect(first.frame.count).toStrictEqual(countOf(listened, 0, 0));
  });

  it('is on a render not kept, a catch-up’s answer, and a deferred render’s frames', async () => {
    const { elapse, engine, fresh, kept, operate } = await openedOf();
    const alice = asserted();
    // Deferred where the memo holds nothing of the part yet: first.
    const deferred = await engine.render(alice, {
      build: BUILD,
      component: suspended.component,
      defer: true,
      props: {},
    });
    const parts = await deferred.parts;
    const shown = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);

    const rendered = await fresh(alice, note, NOTE_B);
    const caughtUp = await engine.view(alice, { subscription: shown.frame.subscription, view: {} });

    expect(listened.notices.map((each) => each.seq)).toStrictEqual([1]);
    expect(deferred.frame).toMatchObject({ count: countOf(listened, 0, 0), deferred: true });
    expect(parts).toMatchObject({ ok: true, value: { frame: { count: countOf(listened, 0, 0) } } });
    expect([rendered, caughtUp].map((each: RenderResult) => each.frame.count)).toStrictEqual([
      countOf(listened, 1, 1),
      countOf(listened, 1, 1),
    ]);
  });

  it("is of a root kept again its keep’s notice, and not the `''` its keep lets go of after (a known limit)", async () => {
    const { engine, kept } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);
    // 64 views more of the user's: the one used longest ago, of `a`, goes, and is told `''`.
    for (let n = 0; n < 64; n += 1) {
      await kept(alice, numbered, { n });
    }

    const again = await kept(alice, note, NOTE_A);
    const ofA = listened.notices.filter((each) => each.rootKey === first.frame.rootKey);

    expect(ofA.map((each) => [each.seq, each.changed, each.digest])).toStrictEqual([
      [1, 0, ''],
      [2, 0, again.frame.digest],
    ]);
    expect(again.frame.count).toStrictEqual(countOf(listened, 2, 0));
    // Its keep let go of the view used longest ago since, told `''` once its section is over: a
    // count past the frame's, which a page reads as missed.
    expect(listened.notices.at(-1)).toMatchObject({ changed: 0, digest: '', seq: 3 });
  });
});

describe('what moves each count a stream opens with', () => {
  it("is `seq` alone of a document load at the bound: its keep lets the oldest go, told `''` after its frame", async () => {
    const opened = await openedOf();
    const { engine, kept } = opened;
    const alice = asserted();
    await atTheBound(opened);

    // A root not kept yet, as a link from outside opens it: kept, the view used longest ago let go.
    const loaded = await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);

    expect(loaded.frame.count).toStrictEqual({ changed: 0, life: listened.opened.life, seq: 0 });
    expect(listened.opened).toMatchObject({ changed: 0, seq: 1 });
  });

  it("is `seq` alone of a root kept again after `''`, as a prefetch keeps it before the stream registers", async () => {
    const opened = await openedOf();
    const { engine, kept } = opened;
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    // `a` let go of by the bound: told `''`.
    await atTheBound(opened);
    const page = await kept(alice, note, NOTE_B);

    // The prefetch: `a` kept again — its digest told — and the view used longest ago let go.
    await kept(alice, note, NOTE_A);
    const listened = heard(engine, alice);

    // `a`'s `''` (1) before the page's frame; after it, the page's own keep's let-go (2), `a` kept
    // again (3), and the prefetch's let-go (4): none a page calls for.
    expect(page.frame.count).toStrictEqual({ changed: 0, life: listened.opened.life, seq: 1 });
    expect(listened.notices).toStrictEqual([]);
    expect(listened.opened).toMatchObject({ changed: 0, seq: 4 });
  });

  it('is both of a view whose digest a commit changed', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    const page = await kept(alice, note, NOTE_A);

    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    const listened = heard(engine, alice);

    expect(page.frame.count).toStrictEqual({ changed: 0, life: listened.opened.life, seq: 0 });
    expect(listened.opened).toMatchObject({ changed: 1, seq: 1 });
  });
});

/** A route whose page renders the note of its param for the request's session: no view of it. */
const NOTE_ROUTE: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'notes/[id]/page.tsx',
  params: ['id'],
  props: { id: 'id' },
  root: note.component,
  route: '/notes/[id]',
  shared: false,
};

describe('the frames that carry a count, and those that carry none', () => {
  it('is the viewer’s own on every frame `frameOf` makes — a shell’s parts’ too — and none on a shared view’s', () => {
    const core = {
      db: { fieldOperations: () => [] },
      noticeCounts: new NoticeCounts(),
      registry: { buildId: BUILD },
      secret: 'the-secret',
    } as unknown as Core;
    const view = {
      assembly: { fields: {}, tree: null },
      digest: 'digest',
      named: {},
      revision: 1,
      shown: {},
      status: 'rendered',
    } as unknown as View;
    const root = { component: note.component, props: NOTE_A };
    const alice: Session = {
      expires: START + 3_600_000,
      id: 'k-alice',
      key: 'k-alice',
      userId: 'alice',
    };
    const demo: Session = { expires: START + 3_600_000, id: 'demo.alice', userId: 'alice' };
    const own = core.noticeCounts.of('alice');

    expect(frameOf(core, alice, root, view).count).toStrictEqual(own);
    expect(
      [
        frameOf(core, demo, root, view),
        frameOf(core, undefined, root, view),
        sharedFrame(core, root, view),
      ].map((frame) => 'count' in frame),
    ).toStrictEqual([false, false, false]);
  });

  it('is the viewer’s own on a route’s render for the session, which no shared view answers', async () => {
    const { engine } = await openedOf({ routes: [NOTE_ROUTE] });
    const alice = asserted();
    const listened = heard(engine, alice);

    const answered = await engine.renderShared(alice, {
      build: BUILD,
      props: NOTE_A,
      route: NOTE_ROUTE.route,
    });

    expect(answered.kind).toBe('session');
    expect(answered.kind === 'session' && answered.result.frame.count).toStrictEqual({
      changed: 0,
      life: listened.opened.life,
      seq: 0,
    });
  });

  it('times no view: a user’s first frame, which makes the count at random, keeps the render', async () => {
    const { engine, kept, stats } = await openedOf();

    const first = await kept(asserted('newcomer'), note, NOTE_A);
    const after = await stats();

    expect(first.frame.count).toMatchObject({ changed: 0, seq: 0 });
    expect({ timed: after.follow.timed, views: after.personalViews }).toStrictEqual({
      timed: {},
      views: 1,
    });
    expect(engine.revision()).toBe(first.frame.revision);
  });
});
