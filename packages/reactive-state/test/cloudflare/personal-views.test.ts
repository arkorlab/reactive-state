import { evictDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { AssertedSession } from '../../src/asserted.ts';
import type { RootRequest } from '../../src/program.ts';
import { readEvents } from '../support/event-stream.ts';
import { BUILD } from '../support/todo-app/build.ts';
import { INCREMENT } from '../support/todo-app/programs.ts';
import { bindingOf, COUNTER, opened, valueOf } from './helpers.ts';

/**
 * The personal views of an object of the application's own sessions, of the test application's
 * tables in D1, which it follows: a view a kept render evaluated is written to the object's storage
 * after the render's answer, and answered with no evaluation once the object starts again, while
 * nothing it read has changed. Its user's streams are told of a view that changed: the user's mark
 * after a stream's opening, and a notice of the view, by the key of the stream session's frames.
 */

/** The counters' board of the counter `main`, which reads the counter alone, kept. */
const BOARD: RootRequest = {
  build: BUILD,
  component: 'components/counter-board',
  kept: true,
  props: { id: 'main' },
};

/** The board, kept, presenting `fence` (`KeptFence`). */
function fenced(fence: string): RootRequest {
  return { ...BOARD, kept: { fence } };
}

function alice(): AssertedSession {
  return { expires: Date.now() + 3_600_000, id: 'k-alice', user: 'alice' };
}

describe('the personal views of an object', () => {
  it('answers a view it kept once the object starts again', async () => {
    const stub = await opened(env.ASSERTED);
    const session = alice();
    const first = valueOf(await stub.render(session, BOARD));
    // After the render's turn, which wrote the view after its answer.
    const kept = await stub.stats();

    await evictDurableObject(stub);
    const again = valueOf(await stub.render(session, BOARD));
    const after = await stub.stats();

    expect({ recorded: kept.personalRecorded, views: kept.personalViews }).toStrictEqual({
      recorded: 1,
      views: 1,
    });
    expect({ answers: after.personalAnswers, renders: after.renders }).toStrictEqual({
      answers: 1,
      renders: 0,
    });
    expect(JSON.stringify(again.tree)).toBe(JSON.stringify(first.tree));
    expect(again.frame.digest).toBe(first.frame.digest);
    expect(JSON.stringify(again.tree)).toContain('count: 0');
  });

  it('answers a view it kept to the fence its render presented over the RPC alone, and evaluates it for another', async () => {
    const stub = await opened(env.ASSERTED);
    const session = alice();
    valueOf(await stub.render(session, fenced('fence-one')));
    const kept = await stub.stats();

    valueOf(await stub.render(session, fenced('fence-one')));
    const same = await stub.stats();
    valueOf(await stub.render(session, fenced('fence-two')));
    const after = await stub.stats();

    expect({
      answers: same.personalAnswers - kept.personalAnswers,
      renders: same.renders - kept.renders,
    }).toStrictEqual({ answers: 1, renders: 0 });
    expect({
      answers: after.personalAnswers - same.personalAnswers,
      renders: after.renders - same.renders,
    }).toStrictEqual({ answers: 0, renders: 1 });
  });

  it('tells its user’s stream of a view a commit changed: the mark after the opening, then the view’s key and digest', async () => {
    const stub = await opened(env.ASSERTED);
    const session = alice();
    const first = valueOf(await stub.render(session, BOARD));
    const stream = valueOf(await stub.events(session, first.frame.subscription));
    const events = readEvents(new Response(stream));
    onTestFinished(async () => {
      await events.cancel();
    });
    const opening = await events.next();
    const counter = valueOf(await stub.render(session, COUNTER));

    valueOf(
      await stub.update(session, {
        binding: bindingOf(counter, COUNTER.component, 'count'),
        operationId: crypto.randomUUID(),
        updaterId: INCREMENT,
      }),
    );
    const told = await events.until((event) => event.event === 'notice');
    const next = valueOf(await stub.render(session, BOARD));

    expect(opening).toStrictEqual({
      data: {
        notice: {
          life: expect.stringMatching(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
          ),
          revision: first.frame.revision,
          changed: 0,
          seq: 0,
        },
      },
      event: 'notice',
    });
    expect(JSON.stringify(next.tree)).toContain('count: 1');
    expect(told).toStrictEqual({
      data: {
        notice: {
          digest: next.frame.digest,
          life: (opening.data as { readonly notice: { readonly life: string } }).notice.life,
          revision: expect.any(Number),
          rootKey: first.frame.rootKey,
          changed: 1,
          seq: 1,
        },
      },
      event: 'notice',
    });

    // Of the commit's revision, or of a read of the log after it: none past the answer's.
    const { revision } = (told.data as { readonly notice: { readonly revision: number } }).notice;

    expect(revision > first.frame.revision && revision <= next.frame.revision).toBe(true);
  });

  it('carries its user’s count on a frame over the RPC, which its stream opens with, and another life once the object starts again', async () => {
    const stub = await opened(env.ASSERTED);
    const session = alice();
    const first = valueOf(await stub.render(session, BOARD));
    const stream = valueOf(await stub.events(session, first.frame.subscription));
    const events = readEvents(new Response(stream));
    onTestFinished(async () => {
      await events.cancel();
    });
    const opening = await events.next();
    const { life } = (opening.data as { readonly notice: { readonly life: string } }).notice;

    await events.cancel();
    await evictDurableObject(stub);
    const again = valueOf(await stub.render(session, BOARD));

    expect(first.frame.count).toStrictEqual({ changed: 0, life, seq: 0 });
    // The count is the object's memory's: begun anew, under another id, as it starts again.
    expect(again.frame.count).toStrictEqual({ changed: 0, life: expect.any(String), seq: 0 });
    expect(again.frame.count?.life).not.toBe(life);
  });
});
