import { expect } from 'vitest';

import type { AuthorityClient } from '../../src/client/contract.ts';
import { valueOf } from './check-property-transfer.ts';
import { clientOf } from './frames.ts';
import { PROPERTY_ROOT, propertyRoute } from './property-consumers.ts';

/** A request-bound route can render for a visitor without a session and sign its next view. */
export async function checkAnonymousPropertyTransfer(client: AuthorityClient): Promise<void> {
  const projection = PROPERTY_ROOT.build;
  const route = { build: projection, props: {}, route: propertyRoute.route };
  const full = valueOf(await client.renderShared(null, route));
  const initial = valueOf(await client.renderShared(null, { ...route, projection, defer: true }));
  const refresh = valueOf(
    await client.view(null, {
      subscription: initial.result.frame.subscription,
      view: {},
      projection,
    }),
  );

  expect(full.kind).toBe('session');
  expect(initial.kind).toBe('session');
  expect(clientOf(full.result.tree, 'property-child').part.props['row']).toStrictEqual({
    title: 'visible title',
    metadata: 'retained by the full consumer',
  });

  for (const result of [initial.result, refresh]) {
    expect(result.status).toBe('rendered');
    expect(clientOf(result.tree, 'property-child').part.props['row']).toStrictEqual({
      title: 'visible title',
    });
    expect(result.frame.digest).toBe(full.result.frame.digest);
    expect(result.parts).toBeUndefined();
  }
}
