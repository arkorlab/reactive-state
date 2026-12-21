import { describe, expect, it, onTestFinished } from 'vitest';

import type { Watched } from '../src/authority/model.ts';
import {
  asserted,
  counted,
  moduleGuarded,
  moduleState,
  openedOf,
  shown,
  START,
  unnoted,
} from './support/personal-views.ts';

/**
 * A returning reader is answered the view kept for them: a
 * ready view no commit marked and no expiry is answered whatever its age within a day of its
 * evaluation. What nothing notes — here, what a module keeps — is shown as of that evaluation, and
 * set right two ways: the page's stream renders the root for its session as it opens, tells the
 * page that it shows otherwise at the same revision, and is taken as the kept view; and the check
 * an answer past 20 s asks for evaluates it again behind the answer. An access decided by what
 * nothing notes is answered so too, until the application expires the user's views.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

describe('a kept view of what nothing notes, answered to a reader back after ten minutes', () => {
  it.each([
    // The stream opens first: its render is taken as the view, and the check asked for goes with it.
    ['the stream’s render, taken as the view', ['stream', 'check'], { adopted: 1, unannounced: 0 }],
    // The check runs first, and shows otherwise; the stream's render is taken as the view after it.
    ['the check behind the answer', ['check', 'stream'], { adopted: 1, unannounced: 1 }],
  ] as const)(
    'shows what it kept at once; the stream tells the page otherwise, and %s leaves the view as it is now',
    async (_, order, expected) => {
      onTestFinished(() => {
        moduleState.value = 'one';
      });
      const { advance, elapse, engine, kept, stats } = await openedOf();
      moduleState.value = 'one';
      await kept(asserted(), unnoted);
      // Changed with no commit: nothing marks the view.
      moduleState.value = 'two';
      advance(10 * MINUTE_MS);
      const back = asserted('alice', 'k-alice-back', START + 2 * HOUR_MS);
      const before = await stats();

      const answered = await kept(back, unnoted);
      const atOnce = await stats();
      const opened: Watched[] = [];
      const steps = {
        // The pump's turn: the check the answer asked for, where it is still asked for.
        check: async () => elapse(0),
        // The page's stream, as it opens with the subscription of the frame it was answered.
        stream: async () => {
          opened.push(await engine.watch(back, answered.frame.subscription));
        },
      };
      for (const step of order) await steps[step]();
      const [watched] = opened;
      const settled = await stats();
      const next = await kept(back, unnoted);
      const after = await stats();

      expect(shown(answered)).toContain('A one');
      expect(counted(before, atOnce, ['personalAnswers', 'renders'])).toStrictEqual({
        personalAnswers: 1,
        renders: 0,
      });
      // What the stream says the page of: a digest other than its frame's, at the same revision.
      expect({
        differs: watched?.digest !== watched?.issued,
        issued: watched?.issued,
        revision: watched?.revision,
      }).toStrictEqual({
        differs: true,
        issued: answered.frame.digest,
        revision: answered.frame.revision,
      });
      expect({
        adopted: settled.personalAdopted - atOnce.personalAdopted,
        unannounced: settled.personalUnannounced - atOnce.personalUnannounced,
      }).toStrictEqual(expected);
      expect(shown(next)).toContain('A two');
      expect(counted(settled, after, ['personalAnswers', 'renders'])).toStrictEqual({
        personalAnswers: 1,
        renders: 0,
      });
    },
  );
});

describe('an access decided by what nothing notes', () => {
  it('is answered as it was kept, ten minutes after it was taken away, until the application expires the user’s views', async () => {
    onTestFinished(() => {
      moduleState.value = 'one';
    });
    const { advance, engine, kept } = await openedOf();
    moduleState.value = 'one';
    await kept(asserted(), moduleGuarded);
    // Taken away with no commit, and no expiry.
    moduleState.value = 'revoked';
    advance(10 * MINUTE_MS);
    const back = asserted('alice', 'k-alice-back', START + 2 * HOUR_MS);

    const stale = await kept(back, moduleGuarded);
    engine.expireKept({ user: 'alice' });
    const expired = await kept(back, moduleGuarded);

    expect({ shown: shown(stale), status: stale.status }).toStrictEqual({
      shown: expect.stringContaining('shown to alice'),
      status: 'rendered',
    });
    expect({ shown: shown(expired), status: expired.status }).toStrictEqual({
      shown: 'null',
      status: 'forbidden',
    });
  });
});
