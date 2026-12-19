import { describe, expect, it } from 'vitest';

import type { Engine } from '../src/authority/index.ts';
import {
  type ComponentProgram,
  componentRef,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../src/program.ts';
import { opened } from './support/todo-app/engine.ts';
import { application, BUILD } from './support/todo-app/programs.ts';

/** The same descendant can be rendered beneath wrappers of different depths. */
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
    shareable,
    updaters: {},
    writable: [],
  };
}

function renderChild(props: Readonly<Record<string, unknown>>, $: RenderScope) {
  const remaining = Number(props['remaining']);
  return remaining === 0
    ? $.h('span', null, 'done')
    : $.h(componentRef('test/depth-child'), { remaining: remaining - 1 });
}

function render(engine: Engine, session: string, wrappers: number, tag: string) {
  return engine.render(session, {
    build: BUILD,
    component: 'test/depth-wrap',
    props: { wrappers, tag },
  });
}

async function fixture(shared: boolean, asynchronous = false): Promise<Engine> {
  const child = program(
    'test/depth-child',
    asynchronous
      ? async (props, $) => {
          await Promise.resolve();
          return renderChild(props, $);
        }
      : renderChild,
    shared,
  );
  const wrap = program('test/depth-wrap', (props, $) => {
    const wrappers = Number(props['wrappers']);
    return wrappers === 0
      ? $.h(componentRef('test/depth-child'), { remaining: 32 })
      : $.h(componentRef('test/depth-wrap'), { wrappers: wrappers - 1, tag: props['tag'] });
  });
  return opened({ programs: [...application.programs, child, wrap] });
}

describe('memoized subtree depth', () => {
  it.each([false, true])('checks a cached subtree at its new depth, shared=%s', async (shared) => {
    const engine = await fixture(shared);
    const session = (await engine.login('alice')).sessionId;

    await expect(render(engine, session, 0, 'warm')).resolves.toBeDefined();
    await expect(render(engine, session, 31, 'limit')).resolves.toBeDefined();
    await expect(render(engine, session, 32, 'too-deep')).rejects.toThrow('more than 64 deep');
    await expect(render(engine, session, 0, 'after-error')).resolves.toBeDefined();
  });

  it('preserves the depth of an asynchronously rendered shared child', async () => {
    const engine = await fixture(true, true);
    const session = (await engine.login('alice')).sessionId;

    await expect(render(engine, session, 0, 'async-warm')).resolves.toBeDefined();
    await expect(render(engine, session, 32, 'async-deep')).rejects.toThrow('more than 64 deep');
  });

  it('carries a reused child depth through an ancestor with siblings', async () => {
    const child = program('test/depth-child', renderChild, true);
    const sibling = program('test/depth-sibling', (props, $) => {
      const wrappers = Number(props['wrappers']);
      return wrappers === 0
        ? [
            $.h(componentRef('test/depth-child'), { remaining: 0 }),
            $.h(componentRef('test/depth-child'), { remaining: 32 }),
          ]
        : $.h(componentRef('test/depth-sibling'), { wrappers: wrappers - 1, tag: props['tag'] });
    });
    const engine = await opened({ programs: [...application.programs, child, sibling] });
    const session = (await engine.login('alice')).sessionId;
    const request = (wrappers: number, tag: string) => {
      return engine.render(session, {
        build: BUILD,
        component: 'test/depth-sibling',
        props: { wrappers, tag },
      });
    };

    await expect(request(0, 'warm')).resolves.toBeDefined();
    await expect(request(31, 'limit')).resolves.toBeDefined();
    await expect(request(32, 'too-deep')).rejects.toThrow('more than 64 deep');
    await expect(request(0, 'after')).resolves.toBeDefined();
  });

  it('rejects a cold subtree at the same excessive depth', async () => {
    const engine = await fixture(false);
    const session = (await engine.login('alice')).sessionId;

    await expect(
      engine.render(session, {
        build: BUILD,
        component: 'test/depth-wrap',
        props: { wrappers: 32, tag: 'cold' },
      }),
    ).rejects.toThrow('more than 64 deep');
  });
});
