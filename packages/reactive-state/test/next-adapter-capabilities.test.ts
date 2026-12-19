import type { NextAdapter } from 'next';
import { describe, expect, it, vi } from 'vitest';

import { createReactiveAdapter } from '../src/next/adapter.ts';

/**
 * What the platform's adapter declares to Next.js 16.5 (`getCapabilities`) reaches Next.js through
 * this one, which is the adapter Next.js loads: Next.js asks no other, and keeps every prerender's
 * bypass as written where the one it loads answers nothing.
 */

const DECLARED = { supportsPrerenderMethodBypass: true, supportsHtmlLimitedBotPrerenders: true };

describe('the reactive-state adapter around a platform’s', () => {
  it('answers what the platform’s declares, asked of it with the config Next.js hands on', () => {
    const getCapabilities = vi.fn<NonNullable<NextAdapter['getCapabilities']>>(() => DECLARED);
    const context = { config: { cacheComponents: true } } as Parameters<typeof getCapabilities>[0];

    const adapter = createReactiveAdapter({ name: 'upwind', getCapabilities });

    expect(adapter.getCapabilities?.(context)).toStrictEqual(DECLARED);
    expect(getCapabilities.mock.calls).toStrictEqual([[context]]);
  });

  it('answers nothing where the platform’s declares nothing, or where it runs alone', () => {
    expect(createReactiveAdapter({ name: 'upwind' }).getCapabilities).toBeUndefined();
    expect(createReactiveAdapter().getCapabilities).toBeUndefined();
  });
});
