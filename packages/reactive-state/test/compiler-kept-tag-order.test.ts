import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

import { keptBody } from '../src/compiler/emit-kept.ts';

describe('a kept root’s cold render', () => {
  it('starts the authority render before the tag hashes finish and returns with both tags', async () => {
    const assertion = { expires: 4_000_000_000_000, id: 'session', user: 'reader' };
    const sessionTag = Promise.withResolvers<string>();
    const cacheTag = vi.fn<(session: string, user: string) => void>();
    const keptUserTag = vi.fn(() => Promise.resolve('user-tag'));
    const renderRoot = vi.fn(() => Promise.resolve('rendered'));
    const returned = vi.fn((result: string) => result);
    const source = keptBody({
      asks: 'asks',
      id: '"example"',
      kept: 'kept',
      life: { profile: 'status' },
      name: 'Root',
      props: undefined,
    })
      .join('\n')
      .replace('export default ', '');
    // eslint-disable-next-line sonarjs/code-eval -- the compiler emitted this from literal test input.
    const entry = runInNewContext(`${stripTypeScriptTypes(source)}\nRoot;`, {
      cacheLife: vi.fn(),
      cacheTag,
      elements: {},
      expire: undefined,
      keptRootTag: () => sessionTag.promise,
      keptSessionOf: () => assertion,
      keptUserTag,
      renderRoot,
      requestSession: () => Promise.resolve(assertion),
      update: undefined,
      view: undefined,
    }) as () => Promise<string>;
    const filling = (async () => returned(await entry()))();
    try {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });

      expect(renderRoot).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ session: assertion }),
      );
      expect(keptUserTag).toHaveBeenCalledExactlyOnceWith(assertion.user);
      expect(cacheTag).not.toHaveBeenCalled();
      expect(returned).not.toHaveBeenCalled();
    } finally {
      sessionTag.resolve('session-tag');
    }

    await expect(filling).resolves.toBe('rendered');
    expect(cacheTag).toHaveBeenCalledExactlyOnceWith('session-tag', 'user-tag');
  });
});
