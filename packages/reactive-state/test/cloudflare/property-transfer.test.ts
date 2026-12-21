import { describe, expect, it } from 'vitest';

import { bindingClient } from '../../src/client/binding.ts';
import { checkAnonymousPropertyTransfer } from '../support/anonymous-property-transfer.ts';
import { checkPropertyTransfer } from '../support/check-property-transfer.ts';
import { opened } from './helpers.ts';

describe('property transfer', () => {
  it('carries a projected view and separately streamed projected parts over the object RPC', async () => {
    const stub = await opened();
    const { original, fallback, projected, routed } = await checkPropertyTransfer(
      bindingClient({ getByName: () => stub }),
    );

    expect(fallback).toBe(original);
    expect(routed).toBe(projected);
  });

  it('projects the anonymous route and its refresh over the object RPC', async () => {
    const stub = await opened();

    await expect(
      checkAnonymousPropertyTransfer(bindingClient({ getByName: () => stub })),
    ).resolves.toBeUndefined();
  });
});
