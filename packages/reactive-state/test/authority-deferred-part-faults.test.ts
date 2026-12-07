import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { refusal } from '../src/authority/errors.ts';
import { type AuthorityErrorEvent, Engine, type EngineOptions } from '../src/authority/index.ts';
import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  PROTOCOL_VERSION,
} from '../src/program.ts';
import { application, BUILD, programs } from './support/program.ts';

/**
 * A fault of a part a session's render deferred (`Deferrer.#complete`) is a render's fault: the
 * application's `onError` is told of it as of any, in place of the authority's log, once, and the
 * answer is what it was. Without the hook the log stays. A refusal is answered as it is and told
 * to nobody, and a fault the render's own code told already (`Call.reported`) is not told twice.
 */

/** What marks the second step's call as told already: set by the row that needs it alone. */
const own = { told: false };

vi.mock(import('../src/authority/evaluation.ts'), async (importOriginal) => {
  const original = await importOriginal();
  class Marked extends original.Call {
    constructor(...made: ConstructorParameters<typeof original.Call>) {
      super(...made);
      if (own.told && made[0].startsWith('The deferred parts of')) {
        this.reported = true;
      }
    }
  }
  return { ...original, Call: Marked };
});

const TIMEOUT_MS = 50;

const broken: ComponentProgram = {
  buildId: BUILD,
  component: 'test/broken',
  evaluate: () => {
    throw new Error('render broke');
  },
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

/** A part that refuses, as an application's own code does where it says no. */
const refusing: ComponentProgram = {
  buildId: BUILD,
  component: 'test/refusing',
  evaluate: () => {
    throw refusal(422, 'MINE', 'refused');
  },
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

const SUSPENSE = moduleRef('react', 'Suspense');

/** A root of `part` alone, inside a `<Suspense>`: what a session's render defers the part of. */
function hubOf(component: string, part: string): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate: (_props, $) => $.h(SUSPENSE, { fallback: null }, $.h(componentRef(part), {})),
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

const brokenHub = hubOf('test/broken-hub', broken.component);
const refusingHub = hubOf('test/refusing-hub', refusing.component);

function spyOnLog() {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {
    // Silenced.
  });
  onTestFinished(() => {
    log.mockRestore();
  });
  return log;
}

/** The turn after the one that met a fault: the hook is called on it. */
async function later(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
}

async function open(options: Partial<EngineOptions> = {}) {
  const engine = new Engine({
    ...application,
    programs: [...programs, broken, refusing, brokenHub, refusingHub],
    timeoutMs: TIMEOUT_MS,
    ...options,
  });
  onTestFinished(async () => {
    await engine.close();
  });
  const alice = await engine.login('alice');
  return { alice: alice.sessionId, engine };
}

describe('the faults of the parts a render deferred', () => {
  type Told = readonly [unknown, AuthorityErrorEvent];

  const INTERNAL = { code: 'INTERNAL_ERROR', message: 'Internal error', ok: false, status: 500 };

  it('is told to onError as a render fault is, once, in place of the log, and answers as before', async () => {
    const log = spyOnLog();
    const told: Told[] = [];
    const { alice, engine } = await open({
      onError: (error, event) => {
        told.push([error, event]);
      },
    });

    await expect(
      engine.render(alice, { build: BUILD, component: brokenHub.component, props: {} }),
    ).rejects.toMatchObject({ message: 'render broke' });

    const deferred = await engine.render(alice, {
      build: BUILD,
      component: brokenHub.component,
      defer: true,
      props: {},
    });

    expect(deferred.frame.deferred).toBe(true);
    await expect(deferred.parts).resolves.toStrictEqual(INTERNAL);

    await later();

    // The same event each way, once each, in place of the authority's own log.
    expect(told.map(([error, event]) => [(error as Error).message, event])).toStrictEqual([
      ['render broke', { component: brokenHub.component, kind: 'render' }],
      ['render broke', { component: brokenHub.component, kind: 'render' }],
    ]);
    expect(log).not.toHaveBeenCalled();
  });

  it('is not told twice of a fault the render’s own code told already, and logs nothing', async () => {
    const log = spyOnLog();
    const told: Told[] = [];
    const { alice, engine } = await open({
      onError: (error, event) => {
        told.push([error, event]);
      },
    });
    own.told = true;
    onTestFinished(() => {
      own.told = false;
    });

    const deferred = await engine.render(alice, {
      build: BUILD,
      component: brokenHub.component,
      defer: true,
      props: {},
    });

    await expect(deferred.parts).resolves.toStrictEqual(INTERNAL);

    await later();

    expect(told).toHaveLength(0);
    expect(log).not.toHaveBeenCalled();
  });

  it('keeps the log of a fault told already where there is no hook', async () => {
    const log = spyOnLog();
    const { alice, engine } = await open();
    own.told = true;
    onTestFinished(() => {
      own.told = false;
    });

    const deferred = await engine.render(alice, {
      build: BUILD,
      component: brokenHub.component,
      defer: true,
      props: {},
    });

    await expect(deferred.parts).resolves.toStrictEqual(INTERNAL);

    expect(log).toHaveBeenCalledTimes(1);
  });

  it('tells nothing of a part’s refusal, which is answered as it is', async () => {
    const log = spyOnLog();
    const told: Told[] = [];
    const { alice, engine } = await open({
      onError: (error, event) => {
        told.push([error, event]);
      },
    });

    const deferred = await engine.render(alice, {
      build: BUILD,
      component: refusingHub.component,
      defer: true,
      props: {},
    });

    await expect(deferred.parts).resolves.toStrictEqual({
      code: 'MINE',
      message: 'refused',
      ok: false,
      status: 422,
    });

    await later();

    expect(told).toHaveLength(0);
    expect(log).not.toHaveBeenCalled();
  });

  it('writes a part’s fault to the log as before without the option', async () => {
    const log = spyOnLog();
    const { alice, engine } = await open();

    const deferred = await engine.render(alice, {
      build: BUILD,
      component: brokenHub.component,
      defer: true,
      props: {},
    });

    await expect(deferred.parts).resolves.toMatchObject({ code: 'INTERNAL_ERROR', ok: false });

    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).toMatch(
      /^A render's deferred parts failed: Error: render broke/u,
    );
  });
});
