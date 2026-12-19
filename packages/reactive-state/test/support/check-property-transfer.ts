import { expect } from 'vitest';

import type { AuthorityClient } from '../../src/client/contract.ts';
import type { Result } from '../../src/program.ts';
import { clientOf } from './frames.ts';
import { PROPERTY_ROOT, propertyRoute } from './property-consumers.ts';

export function valueOf<T>(answer: Result<T>): T {
  if (!answer.ok) throw new Error(answer.message);
  return answer.value;
}

/** The same build reaches an ordinary host again after a compiled host handled the same root. */
export async function checkPropertyTransfer(
  client: AuthorityClient,
): Promise<{ original: string; fallback: string; projected: string; routed: string }> {
  const { sessionId } = valueOf(await client.login('alice'));
  const projection = PROPERTY_ROOT.build;
  const partial = valueOf(
    await client.render(sessionId, { ...PROPERTY_ROOT, defer: true, projection }),
  );

  expect(partial.frame.deferred).toBe(true);

  if (partial.parts === undefined) throw new Error('The deferred child must arrive separately.');
  const completed = valueOf(await partial.parts);

  const full = valueOf(await client.render(sessionId, PROPERTY_ROOT));
  const subscription = full.frame.subscription;
  const smaller = valueOf(await client.view(sessionId, { projection, subscription, view: {} }));
  const expected = {
    props: { row: { title: 'visible title' } },
    slots: {
      header: {
        props: { rows: [{ title: 'visible title', metadata: 'visible to the slot owner' }, null] },
      },
    },
    states: { local: { value: { label: 'full state' } } },
  };

  expect(JSON.stringify(full.tree)).toContain('retained by the full consumer');
  expect(clientOf(smaller.tree, 'property-child').part).toMatchObject(expected);
  expect(JSON.stringify(smaller.tree)).not.toContain('retained by the full consumer');
  expect(smaller.frame).toStrictEqual(full.frame);

  expect(completed.frame.digest).toBe(full.frame.digest);
  expect(JSON.stringify(completed.parts)).toContain('visible title');
  expect(JSON.stringify(completed.parts)).not.toContain('retained by the full consumer');

  const mismatched = valueOf(
    await client.render(sessionId, { ...PROPERTY_ROOT, projection: 'old-build' }),
  );
  const route = valueOf(
    await client.renderShared(sessionId, {
      build: projection,
      props: {},
      route: propertyRoute.route,
      projection,
    }),
  );
  if (route.kind !== 'session') throw new Error('The fixture renders a session route.');
  return {
    original: JSON.stringify(full.tree),
    fallback: JSON.stringify(mismatched.tree),
    projected: JSON.stringify(smaller.tree),
    routed: JSON.stringify(route.result.tree),
  };
}
