import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { OperationCall } from '../src/program.ts';
import { bounded, inPglite, openedAtEnd, settled, within } from './support/apart.ts';
import { engineOf } from './support/drizzle.ts';

const BUILD = 'b_drizzle';
const MODULE = 'actions/capacity';
const PER_SESSION = 16;
const PER_ENGINE = 64;
const TEST_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 1000;
const RESEND_WAIT_MS = 100;
const FULL = { code: 'TOO_MANY_OPERATIONS', status: 429 } as const;

/** A new call of an operation from the test's module. */
function callOf(name: string): OperationCall {
  return { args: [], build: BUILD, module: MODULE, name, operationId: crypto.randomUUID() };
}

/** An engine whose waiting operations share a gate and tell the test once all have started. */
async function open(timeoutMs: number, capacity = PER_SESSION) {
  const setup = await inPglite();
  const gate = Promise.withResolvers<undefined>();
  const started = Promise.withResolvers<undefined>();
  let running = 0;
  const { engine, session } = await engineOf(
    setup,
    (_props, $) => $.h('p', null, 'shown'),
    {
      [MODULE]: {
        ready: () => 'ready',
        waiting: async (): Promise<string> => {
          running += 1;
          if (running === capacity) started.resolve(undefined);
          await gate.promise;
          return 'done';
        },
      },
    },
    { timeoutMs },
  );
  openedAtEnd(gate);
  const operate = (call: OperationCall, sessionId = session) => engine.operate(sessionId, call);
  return {
    login: async (user: string) => (await engine.login(user)).sessionId,
    release: () => {
      gate.resolve(undefined);
    },
    runs: () => running,
    start: (first: OperationCall, sessionId = session) => {
      return Promise.allSettled([
        operate(first, sessionId),
        ...Array.from({ length: PER_SESSION - 1 }, () => operate(callOf('waiting'), sessionId)),
      ]);
    },
    started: started.promise,
    operate,
  };
}

describe('the waits used by off-queue tests', () => {
  it('answers a waiting value and clears each timer when the work settles first', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const error = new Error('The work failed.');

    await expect(settled(Promise.resolve('waiting'))).resolves.toBe('waiting');
    await expect(within(Promise.reject(error), CALL_TIMEOUT_MS)).rejects.toBe(error);
    await expect(bounded(Promise.reject(error))).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the engine’s capacity for operations running apart from the queue', () => {
  it(
    'answers a resend at the session’s capacity and admits a new call after completion',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const engine = await open(TEST_TIMEOUT_MS);
      const first = callOf('waiting');
      const running = engine.start(first);
      await settled(engine.started);

      // The resend enters the queue before the refused call, while the gate is still closed.
      const resend = Promise.allSettled([engine.operate(first)]);
      const next = callOf('ready');

      await expect(engine.operate(next)).rejects.toMatchObject(FULL);

      engine.release();
      const answers = await settled(running);

      expect(answers.every(({ status }) => status === 'fulfilled')).toBe(true);
      await expect(settled(resend)).resolves.toMatchObject([
        {
          status: 'fulfilled',
          value: { deduplicated: true, operationId: first.operationId, result: 'done' },
        },
      ]);
      await expect(engine.operate(next)).resolves.toMatchObject({
        deduplicated: false,
        result: 'ready',
      });
    },
  );

  it(
    'keeps a session’s places after the callers time out until their operation bodies return',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const engine = await open(CALL_TIMEOUT_MS);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const running = engine.start(callOf('waiting'));
      await engine.started;

      await vi.advanceTimersByTimeAsync(CALL_TIMEOUT_MS);
      const answers = await running;

      expect(answers.every(({ status }) => status === 'rejected')).toBe(true);
      expect(answers[0]).toMatchObject({
        reason: { message: expect.stringContaining('did not settle within 1000 ms') },
        status: 'rejected',
      });

      const next = callOf('ready');

      await expect(engine.operate(next)).rejects.toMatchObject(FULL);

      engine.release();
      await vi.advanceTimersByTimeAsync(0);

      await expect(engine.operate(next)).resolves.toMatchObject({
        deduplicated: false,
        result: 'ready',
      });
    },
  );

  it(
    'refuses resends of a timed-out operation while its body finishes, then permits a retry',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const engine = await open(CALL_TIMEOUT_MS, 1);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const call = callOf('waiting');
      const first = Promise.allSettled([engine.operate(call)]);
      await engine.started;
      const waiting = Promise.allSettled([engine.operate(call)]);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(CALL_TIMEOUT_MS);
      const deadline = await first;

      expect(deadline[0]).toMatchObject({
        reason: { message: expect.stringContaining('did not settle within 1000 ms') },
        status: 'rejected',
      });

      const repeated = Promise.allSettled([engine.operate(call)]);
      const answers = within(Promise.all([waiting, repeated]), RESEND_WAIT_MS);
      await vi.advanceTimersByTimeAsync(RESEND_WAIT_MS);

      expect(engine.runs()).toBe(1);
      await expect(answers).resolves.toMatchObject([
        [{ reason: FULL, status: 'rejected' }],
        [{ reason: FULL, status: 'rejected' }],
      ]);

      engine.release();
      await vi.advanceTimersByTimeAsync(0);

      await expect(engine.operate(call)).resolves.toMatchObject({
        deduplicated: false,
        operationId: call.operationId,
        result: 'done',
      });
      expect(engine.runs()).toBe(2);
    },
  );

  it(
    'counts every session toward the engine’s capacity',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const engine = await open(TEST_TIMEOUT_MS, PER_ENGINE);
      const [bob, carol, anotherAlice, anotherBob] = await Promise.all([
        engine.login('bob'),
        engine.login('carol'),
        engine.login('alice'),
        engine.login('bob'),
      ]);
      const running = Promise.all([
        engine.start(callOf('waiting')),
        ...[bob, carol, anotherAlice].map((sessionId) =>
          engine.start(callOf('waiting'), sessionId),
        ),
      ]);
      await settled(engine.started);

      const next = callOf('ready');

      await expect(engine.operate(next, anotherBob)).rejects.toMatchObject(FULL);

      engine.release();
      const answers = (await settled(running)).flat();

      expect(answers.every(({ status }) => status === 'fulfilled')).toBe(true);
      await expect(engine.operate(next, anotherBob)).resolves.toMatchObject({
        deduplicated: false,
        result: 'ready',
      });
    },
  );
});
