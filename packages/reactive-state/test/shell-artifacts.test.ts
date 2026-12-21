import { describe, expect, it } from 'vitest';

import type { StoredArtifact } from '../src/authority/shared-store.ts';
import { NoShellError, ReadShells, shellOfCapture } from '../src/authority/shell-artifacts.ts';

/**
 * The shells an authority keeps read beside its store (`ReadShells`): the newest, within what their
 * artifacts come to, so that shells near the largest an artifact may be take no more of the
 * authority's memory than a few of them would.
 */

/** How long a large shell's document is: two of them, and not three, kept read. */
const LARGE = 4_194_304;
/** How long a small one's is. */
const SMALL = 10;
/** The statuses a capture is tried of. */
const HTTP = { created: 201, ok: 200 } as const;

/** A shell's artifact of `view`, its document `length` characters long. */
function artifactOf(view: string, length: number): StoredArtifact {
  const shell = { capture: 'c', html: 'x'.repeat(length), id: view, postponed: '', status: 200 };
  return {
    body: JSON.stringify(shell),
    created: 1,
    deployment: 'dpl',
    etag: '"e"',
    generation: 1,
    headers: [],
    profile: 'shell',
    view,
  };
}

describe('the shells an authority keeps read', () => {
  it('lets go of the oldest once what they come to passes its budget, however few', () => {
    const shells = new ReadShells();
    const first = shells.of(artifactOf('a', LARGE));
    shells.of(artifactOf('b', LARGE));
    shells.of(artifactOf('c', LARGE));

    expect(shells.of(artifactOf('a', LARGE))).not.toBe(first);
  });

  it('reads anew the shell of a view taken in again, made at the same moment of the same generation', () => {
    const shells = new ReadShells();
    shells.of(artifactOf('a', SMALL));
    // Let go of and taken in again — of an epoch of its own, which its artifact's tag names — and its
    // shell of the same generation made again within the same millisecond, of a capture of its own.
    const again = { ...artifactOf('a', SMALL + 1), etag: '"f"' };

    expect(shells.of(again).html).toHaveLength(SMALL + 1);
  });

  it('keeps small shells read', () => {
    const shells = new ReadShells();
    const first = shells.of(artifactOf('a', SMALL));
    shells.of(artifactOf('b', SMALL));
    shells.of(artifactOf('c', SMALL));

    expect(shells.of(artifactOf('a', SMALL))).toBe(first);
  });
});

/** A capture of the page's prerender, as its Function answers one, of `status`. */
function captureOf(status: number): string {
  return JSON.stringify({ headers: {}, html: '<html></html>', postponed: 'state', status, v: 1 });
}

describe('a capture its page answers', () => {
  it('is a shell of the status 200 alone, which the edge serves', () => {
    expect(shellOfCapture(captureOf(HTTP.ok), 'c').shell.status).toBe(HTTP.ok);
    expect(() => shellOfCapture(captureOf(HTTP.created), 'c')).toThrow(NoShellError);
  });
});
