import { describe, expect, it, onTestFinished } from 'vitest';

import type { AuthorityEngine } from '../src/authority/engine.ts';
import { Engine, startAuthority } from '../src/authority/index.ts';
import { type ComponentProgram, PROTOCOL_VERSION, type RenderScope } from '../src/program.ts';
import { requireUser } from '../src/server/index.ts';
import { textOf } from './support/frames.ts';

/**
 * An authority given no database, as the compile's registry of an application of no `@/db` gives
 * it none: it runs of no tables — it renders the application's components and runs its server
 * operations, apart from its queue as of any database, and keeps each operation's answer for a
 * resend.
 */

const BUILD = 'b_no_database';
const COMPONENT = 'components/greeting';
const MODULE = 'actions/greeting';

const greeting: ComponentProgram = {
  buildId: BUILD,
  component: COMPONENT,
  evaluate: async (_props, $: RenderScope) => {
    const user = await requireUser();
    return $.h('p', null, `Hello, ${user.id}`);
  },
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

/** What the operation `wait` says as it starts, and what it waits for: what a test sets. */
const waiting: { entered: () => void; until: Promise<unknown> } = {
  entered: () => {
    // Nothing waits for it unless a test does.
  },
  until: Promise.resolve(),
};

const operations = {
  [MODULE]: {
    greet: async (name: unknown): Promise<string> => {
      const user = await requireUser();
      return `${user.id} greets ${String(name)}`;
    },
    wait: async (): Promise<string> => {
      waiting.entered();
      await waiting.until;
      return 'waited';
    },
  },
};

/** What `engine` renders of the greeting for Alice, and answers her operation with, sent twice. */
async function renderAndOperate(engine: AuthorityEngine) {
  const { sessionId } = await engine.login('alice');
  const rendered = await engine.render(sessionId, {
    build: BUILD,
    component: COMPONENT,
    props: {},
  });
  const call = {
    args: [{ json: 'Bob' }],
    build: BUILD,
    module: MODULE,
    name: 'greet',
    operationId: crypto.randomUUID(),
  };
  const first = await engine.operate(sessionId, call);
  const again = await engine.operate(sessionId, call);
  return { again, first, text: textOf(rendered.tree) };
}

describe('an authority given no database', () => {
  it('renders, and runs an operation, of no tables', async () => {
    const engine = new Engine({ buildId: BUILD, operations, programs: [greeting] });
    onTestFinished(async () => engine.close());

    const { again, first, text } = await renderAndOperate(engine);

    expect(text).toBe('Hello, alice');
    expect(first).toMatchObject({
      committedRevision: null,
      deduplicated: false,
      result: 'alice greets Bob',
    });
    expect(again).toMatchObject({ deduplicated: true, result: 'alice greets Bob' });
  });

  it('starts as an authority of its own, of no tables', async () => {
    const authority = await startAuthority({ buildId: BUILD, operations, programs: [greeting] });
    onTestFinished(async () => authority.close());

    const { first, text } = await renderAndOperate(authority.engine);

    expect(text).toBe('Hello, alice');
    expect(first).toMatchObject({ deduplicated: false, result: 'alice greets Bob' });
  });

  it('runs an operation apart from its queue: a render is answered while the operation waits', async () => {
    // The operation waits, within its time, for a render it would hold behind it in the queue.
    const engine = new Engine({
      buildId: BUILD,
      operations,
      programs: [greeting],
      timeoutMs: 1000,
    });
    onTestFinished(async () => engine.close());
    const { sessionId } = await engine.login('alice');
    const { promise: entered, resolve: enter } = Promise.withResolvers<undefined>();
    const { promise: rendered, resolve: render } = Promise.withResolvers<undefined>();
    Object.assign(waiting, {
      entered: () => {
        enter(undefined);
      },
      until: rendered,
    });
    onTestFinished(() => {
      Object.assign(waiting, { until: Promise.resolve() });
    });
    const call = { args: [], build: BUILD, module: MODULE, name: 'wait', operationId: 'op-wait' };

    const operating = engine.operate(sessionId, call);
    await entered;
    const page = await engine.render(sessionId, { build: BUILD, component: COMPONENT, props: {} });
    render(undefined);

    expect(textOf(page.tree)).toBe('Hello, alice');
    await expect(operating).resolves.toMatchObject({
      committedRevision: null,
      deduplicated: false,
      result: 'waited',
    });
  });
});
