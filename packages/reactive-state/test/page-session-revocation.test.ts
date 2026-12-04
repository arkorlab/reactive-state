import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { Page } from '../src/runtime/page.ts';
import type { Send } from '../src/runtime/store.ts';
import { BUILD_MISMATCH } from '../src/status.ts';
import { deferred, frameAt } from './support/page.ts';

/** A page whose older layout and newer page can still have different session streams open. */
function mixedPage(session: string | undefined): {
  readonly page: Page;
  readonly refresh: ReturnType<typeof vi.fn<() => void>>;
} {
  const page = new Page();
  onTestFinished(() => {
    page.dispose();
  });
  const refresh = vi.fn<() => void>();
  page.attach('layout', {
    force: vi.fn(),
    frame: frameAt(1, {}, { rootKey: 'layout:a' }),
    refresh,
    session: 'a',
    want: vi.fn(),
  });
  page.attach('page', {
    force: vi.fn(),
    frame: frameAt(2, {}, { rootKey: 'page:current' }),
    refresh,
    session,
    want: vi.fn(),
  });
  return { page, refresh };
}

/** An edit stays pending while its real page store's transport has no answer. */
function edit(page: Page, session: string | undefined, field: string): string | undefined {
  const send: Send = async () => deferred<Awaited<ReturnType<Send>>>().promise;
  return page.store.set({
    binding: `binding:${field}`,
    field,
    send,
    session,
    updaterId: 'set',
    value: 'draft',
  });
}

const SESSIONS = [
  { name: 'a newer named session', session: 'b' },
  { name: 'an anonymous session without a name', session: undefined },
  { name: 'an anonymous session with an empty name', session: '' },
];

describe('revocation from a root of an older session', () => {
  it.each(SESSIONS)('preserves the pending edits and future edits of $name', ({ session }) => {
    const { page, refresh } = mixedPage(session);
    const pending = edit(page, session, 'first');

    expect(pending).toBeDefined();

    page.revoked('Session a ended.', 'UNAUTHENTICATED', undefined, { session: 'a' });

    expect(page.store.session).toBe(session);
    expect(page.store.getStatus()).toMatchObject({ error: null, pending: 1, revoked: false });
    expect(page.store.pendingOf('first').map(({ id }) => id)).toStrictEqual([pending]);
    expect(edit(page, session, 'second')).toBeDefined();
    expect(page.store.getStatus()).toMatchObject({ pending: 2, revoked: false });

    // The originating root still asks for the route independently, once for that session's end.
    page.refresh(0, 'a');
    page.refresh(0, 'a');

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each(SESSIONS)('still revokes matching $name and requests one refresh', ({ session }) => {
    const { page, refresh } = mixedPage(session);
    edit(page, session, 'first');

    page.revoked('Current session ended.', 'UNAUTHENTICATED', undefined, { session });
    page.revoked('Current session ended again.', 'UNAUTHENTICATED', undefined, { session });

    expect(page.store.getStatus()).toMatchObject({
      error: 'Current session ended.',
      pending: 0,
      revoked: true,
    });
    expect(edit(page, session, 'second')).toBeUndefined();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps a current session’s cached render when an earlier session ends', () => {
    const { page } = mixedPage('b');
    const kept = { children: 'kept', frame: frameAt(2, {}, { rootKey: 'kept:b' }), session: 'b' };
    page.keep('older-page', kept);

    page.revoked('Session a ended.', 'UNAUTHENTICATED', undefined, { session: 'a' });

    expect(page.kept(kept.frame.rootKey)).toBe(kept);
  });

  it('still treats a build mismatch from an older root as page-wide', () => {
    const { page, refresh } = mixedPage('b');
    edit(page, 'b', 'first');

    page.revoked('Reload.', BUILD_MISMATCH, undefined, { session: 'a' });

    expect(page.store.getStatus()).toMatchObject({ mismatched: true, pending: 0, revoked: true });
    expect(edit(page, 'b', 'second')).toBeUndefined();
    expect(refresh).not.toHaveBeenCalled();
  });
});
