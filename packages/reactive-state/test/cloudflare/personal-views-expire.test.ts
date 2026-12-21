import { evictDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';

import type { AssertedSession } from '../../src/asserted.ts';
import { bindingClient } from '../../src/client/index.ts';
import type { RootRequest } from '../../src/program.ts';
import { BUILD } from '../support/todo-app/build.ts';
import { type AuthorityStub, opened, valueOf } from './helpers.ts';

/**
 * `expireKept` of the object: the RPC method the application's server calls where it changed what
 * a user may see marks every view the object keeps of the user dirty, in its storage too — the
 * next render evaluates, once the object starts again as well — and nothing of another user's. The
 * pump evaluates a dirty view behind its mark: of an object that has seen no session of the user's,
 * 2 s after it. An eviction waits for that timer, so the pump evaluates the view before the object
 * is let go of, and over the test application's followed tables its row is written ready: the test
 * holds the runtime's timers while it expires and evicts (`vi.useFakeTimers`), so that the object
 * starts again with the view its storage holds dirty.
 */

/** The counters' board of the counter `main`, kept. */
const BOARD: RootRequest = {
  build: BUILD,
  component: 'components/counter-board',
  kept: true,
  props: { id: 'main' },
};

function sessionOf(user: string): AssertedSession {
  return { expires: Date.now() + 3_600_000, id: `k-${user}`, user };
}

describe('expireKept of an object', () => {
  it('has the user’s views evaluated as they are next rendered, once the object starts again too', async () => {
    const stub = await opened(env.ASSERTED);
    const alice = sessionOf('alice');
    const bob = sessionOf('bob');
    valueOf(await stub.render(alice, BOARD));
    valueOf(await stub.render(bob, BOARD));
    // After the second render's turn, which wrote the view after its answer; and of no session of
    // Alice's since the object started again, whose view is due 2 s after the expiry.
    await stub.stats();
    await evictDurableObject(stub);

    // The pump's timer the expiry sets is the test's, which never fires: the eviction does not wait
    // for it, and the object is let go of with the view dirty.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await expect(stub.expireKept({ user: 'alice' })).resolves.toStrictEqual({
        ok: true,
        value: null,
      });

      await evictDurableObject(stub);
    } finally {
      vi.useRealTimers();
    }
    valueOf(await stub.render(alice, BOARD));
    valueOf(await stub.render(bob, BOARD));
    const after = await stub.stats();

    // Alice's evaluated again, Bob's answered of what was kept: of an object started again.
    expect({ answers: after.personalAnswers, renders: after.renders }).toStrictEqual({
      answers: 1,
      renders: 1,
    });
    await expect(stub.expireKept({ session: alice })).resolves.toStrictEqual({
      ok: true,
      value: null,
    });
    await expect(stub.expireKept({ user: 'not a user id' })).resolves.toMatchObject({
      code: 'INVALID_READER',
      ok: false,
      status: 400,
    });
  });

  it('is answered 404 by the binding of an object that knows no such call, as workerd refuses it', async () => {
    const stub = await opened(env.ASSERTED);
    // The object as one of an older build answers it: its class has no such method.
    const older = {
      expireKept: async (reader: unknown): Promise<unknown> => {
        const missing = Reflect.get(stub, 'expireKeptOfAnOlderBuild') as (
          given: unknown,
        ) => Promise<unknown>;
        return Reflect.apply<AuthorityStub, [unknown], Promise<unknown>>(missing, stub, [reader]);
      },
    };

    await expect(
      bindingClient({ getByName: () => older as never }).expireKept({ user: 'alice' }),
    ).resolves.toMatchObject({ code: 'NOT_FOUND', ok: false, status: 404 });
  });
});
