import { describe, expect, it, onTestFinished } from 'vitest';

import type { AuthorityEngine } from '../src/authority/engine.ts';
import { HOLD, Holds } from '../src/authority/holds.ts';
import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  PROTOCOL_VERSION,
  type RenderResult,
  type RenderScope,
} from '../src/program.ts';
import { currentUser } from '../src/server/index.ts';
import { NOTE_BACK_ENDS } from './support/back-ends.ts';

/**
 * A boundary answers before probing a cold child, while a ready shared child stays immediate: over
 * a note the authority keeps, and over one in D1 it follows.
 */
const BUILD = 'b_deferred_shared_children';
const SUSPENSE = moduleRef('react', 'Suspense');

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

/** A real initial answer must beat the child entering evaluation while second-step work is held. */
async function initialBeforeChild(
  engine: AuthorityEngine,
  session: string,
  root: ComponentProgram,
  began: Promise<undefined>,
): Promise<RenderResult> {
  const opening = engine.render(session, {
    build: BUILD,
    component: root.component,
    defer: true,
    props: {},
  });
  const first = await Promise.race([opening, began]);

  expect(first).toBeDefined();

  const initial = await opening;

  expect(initial.frame.deferred).toBe(true);
  expect(JSON.stringify(initial.tree)).toContain('Loading');

  return initial;
}

async function complete(initial: RenderResult): Promise<string> {
  const result = await initial.parts;
  if (result?.ok !== true) throw new Error('No deferred shared child completed.');
  return JSON.stringify(result.value.parts);
}

describe.each(NOTE_BACK_ENDS)('shared children in a deferred boundary, of $name', (backEnd) => {
  it('defers cold and invalidated children, but reuses a ready child across sessions', async () => {
    const holds = new Holds();
    const cold = Promise.withResolvers<undefined>();
    const dirty = Promise.withResolvers<undefined>();
    let held = cold.promise;
    let began = Promise.withResolvers<undefined>();
    let evaluations = 0;
    const child = program(
      'components/child',
      async (_props, $) => {
        evaluations += 1;
        began.resolve(undefined);
        await held;
        const note = await backEnd.read();
        return $.h('p', null, note ?? '');
      },
      true,
    );
    const root = program('components/root', (_props, $) =>
      $.h(SUSPENSE, { fallback: 'Loading' }, $.h(componentRef(child.component), {})),
    );
    const options = {
      [HOLD]: holds.at,
      buildId: BUILD,
      operations: {
        notes: {
          async change(): Promise<void> {
            await backEnd.change('After');
          },
        },
      },
      programs: [child, root],
    };
    const engine = await backEnd.open(options);
    onTestFinished(async () => {
      cold.resolve(undefined);
      dirty.resolve(undefined);
      holds.release('parts');
      await engine.close();
    });
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;
    holds.hold('parts');
    const initial = await initialBeforeChild(engine, alice, root, began.promise);

    expect(evaluations).toBe(0);

    holds.release('parts');
    await began.promise;
    cold.resolve(undefined);

    await expect(complete(initial)).resolves.toContain(backEnd.seeded);
    expect(evaluations).toBe(1);

    const warm = await engine.render(bob, {
      build: BUILD,
      component: root.component,
      defer: true,
      props: {},
    });

    expect({
      deferred: warm.frame.deferred,
      parts: warm.parts,
      tree: JSON.stringify(warm.tree),
      evaluations,
    }).toStrictEqual({
      deferred: undefined,
      parts: undefined,
      tree: expect.stringContaining(backEnd.seeded),
      evaluations: 1,
    });

    await engine.operate(alice, {
      args: [],
      build: BUILD,
      module: 'notes',
      name: 'change',
      operationId: 'op-change',
    });
    held = dirty.promise;
    began = Promise.withResolvers<undefined>();
    holds.hold('parts');
    const changed = await initialBeforeChild(engine, bob, root, began.promise);

    expect(evaluations).toBe(1);

    holds.release('parts');
    await began.promise;
    dirty.resolve(undefined);

    await expect(complete(changed)).resolves.toContain('After');
    expect(evaluations).toBe(2);
  });

  it('defers a cold probe that later discovers the child is private', async () => {
    const holds = new Holds();
    const began = Promise.withResolvers<undefined>();
    let evaluations = 0;
    const child = program(
      'components/private-child',
      async (_props, $) => {
        evaluations += 1;
        began.resolve(undefined);
        const user = await currentUser();
        return $.h('p', null, user?.id ?? 'anonymous');
      },
      true,
    );
    const root = program('components/private-root', (_props, $) =>
      $.h(SUSPENSE, { fallback: 'Loading' }, $.h(componentRef(child.component), {})),
    );
    const options = { [HOLD]: holds.at, buildId: BUILD, programs: [child, root] };
    const engine = await backEnd.open(options);
    onTestFinished(async () => {
      holds.release('parts');
      await engine.close();
    });
    const alice = (await engine.login('alice')).sessionId;
    holds.hold('parts');
    const initial = await initialBeforeChild(engine, alice, root, began.promise);

    expect(evaluations).toBe(0);

    holds.release('parts');

    await expect(complete(initial)).resolves.toContain('alice');
    expect(evaluations).toBe(2);
  });
});
