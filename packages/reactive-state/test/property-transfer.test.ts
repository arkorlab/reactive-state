import { assert, describe, expect, it, onTestFinished } from 'vitest';

import { propertyProjectionOf } from '../src/authority/property-projection.ts';
import { startAuthority } from '../src/authority/start.ts';
import { httpClient } from '../src/client/http.ts';
import type { RenderedModule, RenderedDeferred } from '../src/program.ts';
import { checkAnonymousPropertyTransfer } from './support/anonymous-property-transfer.ts';
import { checkPropertyTransfer } from './support/check-property-transfer.ts';
import { frameOf } from './support/frames.ts';
import { PROPERTY_ROOT, propertyPrograms, propertyRoute } from './support/property-consumers.ts';
import { program } from './support/todo-app/build.ts';

describe('property transfer', () => {
  it('carries only certified props over HTTP for the requesting build and preserves the complete frame', async () => {
    const authority = await startAuthority({ programs: propertyPrograms, routes: [propertyRoute] });
    onTestFinished(async () => authority.close());
    const { original, fallback, projected, routed } = await checkPropertyTransfer(
      httpClient({ token: authority.token, url: authority.url }),
    );

    expect(fallback).toBe(original);
    expect(routed).toBe(projected);
  });

  it('projects the anonymous route and its refresh over HTTP', async () => {
    const authority = await startAuthority({ programs: propertyPrograms, routes: [propertyRoute] });
    onTestFinished(async () => authority.close());

    await expect(
      checkAnonymousPropertyTransfer(httpClient({ token: authority.token, url: authority.url })),
    ).resolves.toBeUndefined();
  });

  it('answers a kept render using the host that asked for it, in either order', async () => {
    const authority = await startAuthority({ programs: propertyPrograms, sessions: 'asserted' });
    onTestFinished(async () => authority.close());
    const root = { ...PROPERTY_ROOT, kept: true } as const;
    const session = { expires: Date.now() + 60_000, id: 'reader-session', user: 'reader' };
    const first = await authority.engine.render(session, { ...root, projection: root.build });
    const full = await authority.engine.render(session, root);
    const hit = await authority.engine.render(session, { ...root, projection: root.build });

    expect(JSON.stringify(first.tree)).not.toContain('retained by the full consumer');
    expect(JSON.stringify(full.tree)).toContain('retained by the full consumer');
    expect(hit.tree).toStrictEqual(first.tree);
    expect(hit.frame.digest).toBe(full.frame.digest);
    await expect(authority.engine.stats()).resolves.toMatchObject({ personalAnswers: 2 });
  });

  it('retains deferred descendants reached through a module wrapper', async () => {
    const plan = propertyProjectionOf(propertyPrograms);
    assert.isDefined(plan);
    const frame = frameOf(2, 1);
    const label: RenderedModule = {
      kind: 'module',
      module: 'property-card',
      name: 'default',
      key: null,
      children: [],
      props: { rows: [{ title: 'read', subtitle: 'visible to the wrapper' }] },
    };
    const direct: RenderedDeferred = { kind: 'deferred', key: null, part: 'direct' };
    const wrapped: RenderedDeferred = { ...direct, part: 'wrapped' };
    const suspense: RenderedModule = {
      ...label,
      module: 'react',
      name: 'Suspense',
      props: {},
      children: [direct],
    };
    const wrapper: RenderedModule = {
      ...label,
      name: 'Wrapper',
      props: {},
      children: [{ ...suspense, children: [wrapped] }],
    };
    const answer = plan({
      status: 'rendered',
      frame,
      tree: [wrapper, suspense],
      parts: Promise.resolve({
        ok: true,
        value: { frame, parts: { direct: label, wrapped: label } },
      }),
    });

    await expect(answer.parts).resolves.toStrictEqual({
      ok: true,
      value: {
        frame,
        parts: {
          wrapped: label,
          direct: { ...label, props: { rows: [{ title: 'read' }] } },
        },
      },
    });
  });

  it('preserves own keys and shared values when a list is projected, and keeps opaque consumers intact', () => {
    const paths = [
      [null, 'details', 'a'],
      [null, 'details', '__proto__'],
      [null, 'details', 'missing'],
      [null, 'details', 'z'],
    ];
    const plan = propertyProjectionOf([
      {
        ...program('root', () => null),
        propertyReads: { modules: { 'cards#Card': { rows: paths } } },
      },
    ]);
    assert.isDefined(plan);
    const rows = [{ details: { z: 0, ['__proto__']: false, unused: 'unused', a: null } }, null];
    const card: RenderedModule = {
      kind: 'module',
      module: 'cards',
      name: 'Card',
      key: 'first',
      props: { rows },
      children: [],
    };
    const hidden = { ...card, name: 'Opaque' };
    const shared = {
      kind: 'shared',
      component: 'parent',
      key: null,
      child: 'c',
      generation: 1,
      digest: 'd',
      tree: card,
    } as const;
    const source = [card, { ...card, key: 'second' }, hidden, shared];
    const response = plan({ tree: source, frame: frameOf(2, 1), status: 'rendered' });
    const nodes = response.tree as readonly RenderedModule[];
    const subset = nodes[0]?.props['rows'] as typeof rows;
    const subsetItem = subset[0];

    expect(subset).toStrictEqual([{ details: { z: 0, ['__proto__']: false, a: null } }, null]);
    expect(Object.keys(subsetItem?.details ?? {})).toStrictEqual(['z', '__proto__', 'a']);
    expect(nodes[1]?.props['rows']).toBe(subset);
    expect(nodes[2]).toBe(hidden);
    expect(nodes[3]).toBe(shared);
    expect(card.props['rows']).toBe(rows);
  });
});
