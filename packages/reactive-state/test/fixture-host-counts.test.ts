import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET as get } from '../../../fixtures/next-project-todo/src/app/api/fixture/shared-child-counts/route.ts';
import { sharedChildCounts } from '../src/next/shared-children.ts';
import { shellCounts } from '../src/next/shell-root.ts';

const TOKEN = 'fixture-token';
const ENDPOINT = 'http://localhost:3000/api/fixture/shared-child-counts';

describe('the fixture-owned host measurements', () => {
  beforeEach(() => {
    vi.stubEnv('REACTIVE_ENGINE_TOKEN', TOKEN);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, 'wrong-token'])('hides its counts for token %s', (token) => {
    const headers = token === undefined ? {} : { 'x-reactive-internal': token };
    const response = get(new Request(ENDPOINT, { headers }));

    expect(response.status).toBe(404);
  });

  it('answers a private snapshot only to the configured token', async () => {
    const counts = sharedChildCounts();
    const shells = shellCounts();
    const before = { ...counts };
    const shellsBefore = { ...shells };
    try {
      const response = get(new Request(ENDPOINT, { headers: { 'x-reactive-internal': TOKEN } }));
      counts.renders += 1;
      shells.captures += 1;

      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      await expect(response.json()).resolves.toStrictEqual({
        sharedChildren: before,
        shells: shellsBefore,
      });
    } finally {
      Object.assign(counts, before);
      Object.assign(shells, shellsBefore);
    }
  });
});
