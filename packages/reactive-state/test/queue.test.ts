import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { HOLD, Holds } from '../src/authority/holds.ts';
import type { EngineOptions } from '../src/authority/model.ts';
import { Queue } from '../src/authority/queue.ts';
import { type ComponentProgram, PROTOCOL_VERSION, type RenderResult } from '../src/program.ts';
import { opened } from './support/todo-app/engine.ts';

/**
 * The authority's one queue (`queue.ts`): each call runs after everything queued before it, how
 * many wait for their turn is known, and a turn that throws lets the next one run. Its closing
 * refuses a call that joined after the closing's last drain took the queue's end, as the queue
 * was before it was a module of its own: the drain is the queue's end itself, which the closing
 * resumes of before any call queued behind it begins.
 */

/** A queue, and how many of its turns ended. */
function queueOf(): Queue & { readonly turns: () => number } {
  let turns = 0;
  const queue = new Queue(() => {
    turns += 1;
  });
  return Object.assign(queue, { turns: () => turns });
}

describe('the authority’s queue', () => {
  it('runs each call after those queued before it, one at a time', async () => {
    const queue = queueOf();
    const order: string[] = [];
    const first = Promise.withResolvers<undefined>();

    const one = queue.run(async () => {
      order.push('one begins');
      await first.promise;
      order.push('one ends');
      return 1;
    });
    const two = queue.run(() => {
      order.push('two');
      return 2;
    });
    const three = queue.run(() => {
      order.push('three');
      return 3;
    });
    await Promise.resolve();
    first.resolve(undefined);

    await expect(Promise.all([one, two, three])).resolves.toStrictEqual([1, 2, 3]);
    expect(order).toStrictEqual(['one begins', 'one ends', 'two', 'three']);
  });

  it('counts the calls that wait for their turn, not the one whose turn it is', async () => {
    const queue = queueOf();
    const held = Promise.withResolvers<undefined>();
    const seen: number[] = [];

    expect(queue.waiting).toBe(0);

    const one = queue.run(async () => {
      seen.push(queue.waiting);
      await held.promise;
      seen.push(queue.waiting);
    });

    expect(queue.waiting).toBe(1);

    const two = queue.run(() => {
      seen.push(queue.waiting);
    });

    expect(queue.waiting).toBe(2);

    await Promise.resolve();
    await Promise.resolve();

    // The first has its turn: only the second waits.
    expect(queue.waiting).toBe(1);

    held.resolve(undefined);
    await Promise.all([one, two]);

    expect(seen).toStrictEqual([1, 1, 0]);
    expect({ turns: queue.turns(), waiting: queue.waiting }).toStrictEqual({
      turns: 2,
      waiting: 0,
    });
  });

  it('lets the next call run after a turn that throws, and tells each turn’s end', async () => {
    let turned = 0;
    const queue = new Queue(() => {
      turned += 1;
    });

    const failed = queue.run(async () => {
      await Promise.resolve();
      throw new Error('the turn failed');
    });
    const next = queue.run(() => 'ran');

    await expect(failed).rejects.toThrow('the turn failed');
    await expect(next).resolves.toBe('ran');
    expect({ turned, waiting: queue.waiting }).toStrictEqual({ turned: 2, waiting: 0 });
  });

  it('refuses a call whose turn comes once it is closed, after what was queued is over', async () => {
    const queue = queueOf();
    const held = Promise.withResolvers<undefined>();
    const before = queue.run(async () => {
      await held.promise;
      return 'before';
    });
    const drained = queue.drained();

    held.resolve(undefined);
    await drained;
    queue.close();

    await expect(before).resolves.toBe('before');
    await expect(queue.run(() => 'after')).rejects.toThrow('The authority is closed');
    expect(queue.waiting).toBe(0);
  });
});

const BUILD = 'b_queue_close';

/** A page that awaits as it renders: a render of it is under way across turns of the event loop. */
const PAGE: ComponentProgram = {
  buildId: BUILD,
  component: 'components/page',
  evaluate: async (_props, $) => {
    await Promise.resolve();
    return $.h('p', null, 'page');
  },
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

describe('the authority’s closing', () => {
  it('refuses a call that joins the queue after its last drain took the queue’s end', async () => {
    const holds = new Holds();
    const engine = await opened({
      [HOLD]: holds.at,
      buildId: BUILD,
      programs: [PAGE],
    } as Partial<EngineOptions>);
    onTestFinished(async () => {
      holds.release('outer');
      await engine.close();
    });
    const { sessionId } = await engine.login('alice');
    const root = { build: BUILD, component: PAGE.component, props: {} };
    // The queue's own drain, which the spy calls: the method as the class declares it.
    const original = Object.getOwnPropertyDescriptor(Queue.prototype, 'drained')?.value as (
      this: Queue,
    ) => Promise<undefined>;
    let drains = 0;
    let held: Promise<RenderResult> | undefined;
    let joined: Promise<RenderResult> | undefined;
    // The closing's last drain takes the end of a queue a render still holds; a render joins it
    // once the drain's caller awaits it, before that render's turn is over.
    const drained = vi.spyOn(Queue.prototype, 'drained').mockImplementation(function drainedAt(
      this: Queue,
    ) {
      drains += 1;
      if (drains === 2) {
        holds.hold('outer');
        held = engine.render(sessionId, { ...root, defer: true });
      }
      const draining = original.call(this);
      if (drains === 2) {
        queueMicrotask(() => {
          joined = engine.render(sessionId, root);
        });
      }
      return draining;
    });
    onTestFinished(() => {
      drained.mockRestore();
    });

    const closing = engine.close();
    await vi.waitFor(() => {
      expect(drains).toBe(2);
    });
    await holds.reached('outer');
    holds.release('outer');

    await expect(held).resolves.toMatchObject({ status: 'rendered' });
    await expect(joined).rejects.toThrow('The authority is closed');

    await closing;
  });
});
