import { describe, expect, it } from 'vitest';

import { standInOf } from '../src/vite/stand-ins.ts';

/**
 * Which modules Vite's plugin answers with a component's root: an import of a component's source of
 * the application's own, as Next.js's loader takes one; of any query but those by which Vite answers
 * a module otherwise than as code, which are the source's.
 */

describe('the modules the Vite plugin answers with a root', () => {
  it("answers an import of a component's source, of a query Vite adds to an import too", () => {
    expect(standInOf('/app/src/components/counter.reactive.tsx')).toBe(
      '/app/src/components/counter.reactive.tsx',
    );
    expect(standInOf('/app/src/components/counter.reactive.tsx?t=1700000000')).toBe(
      '/app/src/components/counter.reactive.tsx',
    );
  });

  it("leaves Vite the source's text, its URL and a worker of it, and a dependency's component", () => {
    for (const query of ['raw', 'url', 'inline', 'worker', 'sharedworker', 'no-inline']) {
      expect(standInOf(`/app/src/components/counter.reactive.tsx?${query}`)).toBeUndefined();
    }

    expect(standInOf('/app/node_modules/kit/counter.reactive.tsx')).toBeUndefined();
    expect(standInOf(String.raw`C:\app\node_modules\kit\counter.reactive.tsx`)).toBeUndefined();
    expect(standInOf('/app/src/components/counter.tsx')).toBeUndefined();
    expect(standInOf(null)).toBeUndefined();
  });
});
