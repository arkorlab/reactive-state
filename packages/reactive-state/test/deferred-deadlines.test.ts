import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { HOLD, Holds } from '../src/authority/holds.ts';
import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  type PartsAnswer,
  PROTOCOL_VERSION,
  type RenderScope,
  type Result,
} from '../src/program.ts';
import { NOTE_BACK_ENDS, type NoteBackEnd } from './support/back-ends.ts';

/** One deadline of a deferred render, over a note the authority keeps and one in D1 it follows. */
const BUILD = 'b_deferred_deadlines';
const TIME = { call: 100, child: 60, cleanup: 300, fast: 10, outer: 60 } as const;

function program(
  component: string,
  evaluate: (props: Readonly<Record<string, unknown>>, $: RenderScope) => unknown,
  shareable = false,
): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate,
    protocolVersion: PROTOCOL_VERSION,
    ...(shareable && { shareable: true }),
    updaters: {},
    writable: [],
  };
}

async function pause(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** Real queued work with both the timers and their monotonic clock advanced deterministically. */
async function fixture({ open, read, seeded }: NoteBackEnd, shared: boolean, delay: number) {
  const holds = new Holds();
  const outerBegan = Promise.withResolvers<undefined>();
  const childBegan = Promise.withResolvers<undefined>();
  const counted = { evaluations: 0 };
  const child = program(
    'components/child',
    async (_props, $) => {
      counted.evaluations += 1;
      childBegan.resolve(undefined);
      if (delay > 0) await pause(delay);
      const note = await read();
      return $.h('p', null, note ?? '');
    },
    shared,
  );
  const root = program('components/root', async (_props, $) => {
    outerBegan.resolve(undefined);
    await pause(TIME.outer);
    return $.h(
      moduleRef('react', 'Suspense'),
      { fallback: 'Loading' },
      $.h(componentRef(child.component), {}),
    );
  });
  const options = {
    [HOLD]: holds.at,
    buildId: BUILD,
    programs: [child, root],
    timeoutMs: TIME.call,
  };
  const engine = await open(options);
  const session = (await engine.login('alice')).sessionId;
  const faults: string[] = [];
  const logs = vi.spyOn(console, 'error').mockImplementation((message: unknown) => {
    faults.push(String(message));
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  onTestFinished(async () => {
    holds.release('parts');
    try {
      await vi.advanceTimersByTimeAsync(TIME.cleanup);
      await engine.close();
    } finally {
      vi.useRealTimers();
      logs.mockRestore();
    }
  });
  async function start() {
    const opening = engine.render(session, {
      build: BUILD,
      component: root.component,
      defer: true,
      props: {},
    });
    await outerBegan.promise;
    await vi.advanceTimersByTimeAsync(TIME.outer);
    const initial = await opening;

    expect(initial.frame.deferred).toBe(true);

    if (initial.parts === undefined) throw new Error('No deferred parts were returned.');
    return { initial, parts: initial.parts };
  }
  return { childBegan: childBegan.promise, counted, engine, faults, holds, seeded, start };
}

/** The child cannot spend a second full timeout, and the next queued call is released on time. */
async function remainingBudget(backEnd: NoteBackEnd, shared: boolean): Promise<void> {
  const test = await fixture(backEnd, shared, TIME.child);
  const { parts } = await test.start();

  await test.childBegan;

  let outcome: Result<PartsAnswer> | undefined;
  const finished = (async (): Promise<void> => {
    outcome = await parts;
  })();
  let released = false;
  const queued = (async (): Promise<void> => {
    await test.engine.stats();

    released = true;
  })();

  await vi.advanceTimersByTimeAsync(TIME.call - TIME.outer);

  expect({
    outcome,
    released,
    evaluations: test.counted.evaluations,
    faults: test.faults,
  }).toMatchObject({
    outcome: { message: 'Internal error', ok: false },
    released: true,
    evaluations: 1,
    faults: [expect.stringContaining(`within ${String(TIME.call)} ms`)],
  });

  await finished;
  await queued;
}

/** An expired gap before the parts begin grants no application code a fresh evaluation. */
async function expiredBeforeParts(backEnd: NoteBackEnd, shared: boolean): Promise<void> {
  const test = await fixture(backEnd, shared, 0);

  test.holds.hold('parts');

  const { parts } = await test.start();

  await test.holds.reached('parts');

  const queued = test.engine.stats();
  await vi.advanceTimersByTimeAsync(TIME.call);

  test.holds.release('parts');

  await expect(parts).resolves.toMatchObject({ message: 'Internal error', ok: false });
  expect(test.counted.evaluations).toBe(0);

  await queued;
}

/** A child completing within the remaining time still answers at the first step's revision. */
async function completedWithinBudget(backEnd: NoteBackEnd, shared: boolean): Promise<void> {
  const test = await fixture(backEnd, shared, TIME.fast);
  const { initial, parts } = await test.start();

  await test.childBegan;

  await vi.advanceTimersByTimeAsync(TIME.fast);
  const completed = await parts;

  expect(completed).toMatchObject({
    ok: true,
    value: { frame: { revision: initial.frame.revision } },
  });
  expect(JSON.stringify(completed)).toContain(test.seeded);
  expect(test.counted.evaluations).toBe(1);
}

describe.each(NOTE_BACK_ENDS)('one deadline across a deferred render, of $name', (backEnd) => {
  it.each([false, true])(
    'releases the queue at the original deadline (shared=%s)',
    async (shared) => {
      await expect(remainingBudget(backEnd, shared)).resolves.toBeUndefined();
    },
  );

  it.each([false, true])(
    'starts no expired deferred application work (shared=%s)',
    async (shared) => {
      await expect(expiredBeforeParts(backEnd, shared)).resolves.toBeUndefined();
    },
  );

  it.each([false, true])('completes within the remaining budget (shared=%s)', async (shared) => {
    await expect(completedWithinBudget(backEnd, shared)).resolves.toBeUndefined();
  });
});
