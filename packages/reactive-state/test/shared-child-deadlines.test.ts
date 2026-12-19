import { describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../src/program.ts';
import { NOTE_BACK_ENDS, type NoteBackEnd } from './support/back-ends.ts';

/**
 * Every child probe spends the enclosing render's time, including its deferred step: over a note
 * the authority keeps, and over one in D1 it follows, of the same cases.
 */
const BUILD = 'b_child_deadlines';
const TIME = { call: 50, cleanup: 200, component: 30, root: 10 } as const;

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

/**
 * Moves the test's clock `milliseconds` on, a millisecond at a time, each of `reads` answered
 * before the next: a read of a table in D1 is answered a turn of the event loop later, which no
 * timer of the test's moves, where one of a table the authority keeps is answered at once.
 */
async function elapse(milliseconds: number, reads: ReadonlySet<Promise<unknown>>): Promise<void> {
  for (let elapsed = 0; elapsed < milliseconds; elapsed += 1) {
    await vi.advanceTimersByTimeAsync(1);
    await Promise.allSettled(reads);
  }
}

/** A real queued render must release its turn at one deadline, before the third slow probe. */
async function checkDeadline(
  { change, open, read }: NoteBackEnd,
  { deferred, dirty }: { readonly deferred: boolean; readonly dirty: boolean },
): Promise<void> {
  const began = Promise.withResolvers<undefined>();
  let slow = false;
  let evaluations = 0;
  const reads = new Set<Promise<unknown>>();
  const child = program(
    'components/child',
    async (props, $) => {
      evaluations += 1;
      if (slow) {
        began.resolve(undefined);
        await pause(TIME.component);
      }
      const reading = read();
      reads.add(reading);
      const note = await reading;
      return $.h('p', null, `${String(props['number'])}: ${note ?? ''}`);
    },
    true,
  );
  const root = program('components/root', async (_props, $) => {
    if (slow && !deferred) await pause(TIME.root);
    const children = [0, 1, 2].map((number) =>
      $.h(componentRef(child.component), { key: number, number }),
    );
    if (deferred) {
      return $.h(moduleRef('react', 'Suspense'), { fallback: 'Loading' }, ...children);
    }
    return $.h('main', null, ...children);
  });
  const engine = await open({
    buildId: BUILD,
    operations: {
      notes: {
        async change(): Promise<void> {
          await change('After');
        },
      },
    },
    programs: [child, root],
    timeoutMs: TIME.call,
  });
  onTestFinished(async () => {
    await elapse(TIME.cleanup, reads);
    await engine.close();
    vi.useRealTimers();
  });
  const session = (await engine.login('alice')).sessionId;
  if (dirty) {
    await engine.render(session, { build: BUILD, component: root.component, props: {} });
    await engine.operate(session, {
      args: [],
      build: BUILD,
      module: 'notes',
      name: 'change',
      operationId: 'op-change',
    });
  }
  slow = true;
  evaluations = 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let outcome: string | undefined;
  const rendering = engine.render(session, {
    build: BUILD,
    component: root.component,
    ...(deferred && { defer: true }),
    props: {},
  });
  const finished = (async (): Promise<void> => {
    try {
      const result = await rendering;
      if (result.parts === undefined) {
        outcome = 'rendered';
        return;
      }
      const parts = await result.parts;
      outcome = parts.ok ? 'completed parts' : parts.message;
    } catch (error) {
      outcome = String(error);
    }
  })();
  if (deferred) await began.promise;
  let queueReleased = false;
  const queued = (async (): Promise<void> => {
    await engine.stats();
    queueReleased = true;
  })();

  await elapse(TIME.call, reads);

  expect(outcome).toContain(
    deferred ? 'Internal error' : `did not settle within ${String(TIME.call)} ms`,
  );
  expect(evaluations).toBe(2);
  expect(queueReleased).toBe(true);

  await finished;
  await queued;
}

describe.each(NOTE_BACK_ENDS)('shared child probe deadlines, of $name', (backEnd) => {
  it.each([
    { deferred: false, dirty: false },
    { deferred: false, dirty: true },
    { deferred: true, dirty: false },
  ])('uses one deadline for cold or dirty probes (%j)', async (options) => {
    await expect(checkDeadline(backEnd, options)).resolves.toBeUndefined();
  });
});
