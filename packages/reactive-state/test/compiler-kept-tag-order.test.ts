import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

import { keptBody } from '../src/compiler/emit-kept.ts';

/** What a kept root's entry is run with: each name it imports, or reads of the build's own. */
interface Entry {
  readonly cacheTag: ReturnType<typeof vi.fn<(session: string, user: string) => void>>;
  readonly fence: PromiseWithResolvers<string>;
  readonly keptFence: ReturnType<typeof vi.fn<(user: string) => Promise<string>>>;
  readonly keptUserTag: ReturnType<typeof vi.fn<(user: string) => Promise<string>>>;
  readonly renderRoot: ReturnType<typeof vi.fn<(options: unknown) => Promise<string>>>;
  readonly run: () => Promise<string>;
  readonly sessionTag: PromiseWithResolvers<string>;
}

const ASSERTION = { expires: 4_000_000_000_000, id: 'session', user: 'reader' };

/** The function that keeps the root, as `keptBody` writes it, run against test doubles of its names. */
function keptEntry(): Entry {
  const sessionTag = Promise.withResolvers<string>();
  const fence = Promise.withResolvers<string>();
  const cacheTag = vi.fn<(session: string, user: string) => void>();
  const keptUserTag = vi.fn<(user: string) => Promise<string>>(() => Promise.resolve('user-tag'));
  const keptFence = vi.fn<(user: string) => Promise<string>>(() => fence.promise);
  const renderRoot = vi.fn<(options: unknown) => Promise<string>>(() =>
    Promise.resolve('rendered'),
  );
  const source = keptBody({
    asks: 'asks',
    fence: 'keptFence',
    id: '"example"',
    kept: 'kept',
    life: { profile: 'status' },
    name: 'Root',
    props: undefined,
  })
    .join('\n')
    .replace('export default ', '');
  // eslint-disable-next-line sonarjs/code-eval -- the compiler emitted this from literal test input.
  const run = runInNewContext(`${stripTypeScriptTypes(source)}\nRoot;`, {
    cacheLife: vi.fn(),
    cacheTag,
    elements: {},
    expire: undefined,
    forget: undefined,
    keptFence,
    keptRootTag: () => sessionTag.promise,
    keptSessionOf: () => ASSERTION,
    keptUserTag,
    renderRoot,
    requestSession: () => Promise.resolve(ASSERTION),
    update: undefined,
    view: undefined,
  }) as () => Promise<string>;
  return { cacheTag, fence, keptFence, keptUserTag, renderRoot, run, sessionTag };
}

/** Lets what is already settled run its continuations. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

describe('a kept root’s cold render', () => {
  it('starts the authority render before the tag hashes finish and returns with both tags', async () => {
    const entry = keptEntry();
    const returned = vi.fn((result: string) => result);
    entry.fence.resolve('fence');
    const filling = (async () => returned(await entry.run()))();
    try {
      await settle();

      expect(entry.renderRoot).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ fence: 'fence', session: ASSERTION }),
      );
      expect(entry.keptUserTag).toHaveBeenCalledExactlyOnceWith(ASSERTION.user);
      expect(entry.cacheTag).not.toHaveBeenCalled();
      expect(returned).not.toHaveBeenCalled();
    } finally {
      entry.sessionTag.resolve('session-tag');
    }

    await expect(filling).resolves.toBe('rendered');
    expect(entry.cacheTag).toHaveBeenCalledExactlyOnceWith('session-tag', 'user-tag');
  });

  it('reads the tags while the fence is still being read, not after it', async () => {
    const entry = keptEntry();
    const filling = entry.run();
    try {
      await settle();

      expect(entry.keptFence).toHaveBeenCalledExactlyOnceWith(ASSERTION.user);
      expect(entry.keptUserTag).toHaveBeenCalledExactlyOnceWith(ASSERTION.user);
      expect(entry.renderRoot).not.toHaveBeenCalled();
    } finally {
      entry.fence.resolve('fence');
      entry.sessionTag.resolve('session-tag');
    }

    await expect(filling).resolves.toBe('rendered');
    expect(entry.renderRoot).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ fence: 'fence' }),
    );
    expect(entry.cacheTag).toHaveBeenCalledExactlyOnceWith('session-tag', 'user-tag');
  });
});
