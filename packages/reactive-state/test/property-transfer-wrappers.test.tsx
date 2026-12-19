import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, onTestFinished } from 'vitest';

import { startAuthority } from '../src/authority/start.ts';
import { renderTree } from '../src/next/render.ts';
import { moduleRef } from '../src/program.ts';
import { BUILD, program } from './support/todo-app/build.ts';

interface Row {
  readonly title: string;
  readonly subtitle: string;
}

function Label({ data }: { readonly data: Row }) {
  return <b>{data.title}</b>;
}

function Wrapper({
  children,
  detail,
}: {
  readonly children: ReactNode;
  readonly detail: ReactNode;
}) {
  if (!isValidElement<{ data: Row }>(children) || !isValidElement<{ data: Row }>(detail))
    throw new Error('Expected the original label elements.');
  return (
    <section>
      {children.props.data.subtitle}
      {detail.props.data.subtitle}
      {children}
    </section>
  );
}

describe('elements observed by a module wrapper', () => {
  it('keeps props observed through an authority-rendered child or element-valued prop', async () => {
    const label = moduleRef('ui', 'Label');
    const source = program('root', (_props, $) => {
      return $.h(
        'main',
        {},
        $.h(
          moduleRef('ui', 'Wrapper'),
          { detail: $.h(label, { data: { title: 'detail', subtitle: 'detail caption' } }) },
          $.h(label, { data: { title: 'child', subtitle: 'child caption' } }),
        ),
        $.h(label, { data: { title: 'direct', subtitle: 'unused caption' } }),
      );
    });
    const authority = await startAuthority({
      programs: [{ ...source, propertyReads: { modules: { 'ui#Label': { data: [['title']] } } } }],
      sessions: 'asserted',
    });
    onTestFinished(async () => authority.close());
    const root = { build: BUILD, component: 'root', props: {} };
    const session = { expires: Date.now() + 60_000, id: 'reader-session', user: 'reader' };
    const full = await authority.engine.render(session, root);
    const picked = await authority.engine.render(session, { ...root, projection: BUILD });
    const registry = {
      build: BUILD,
      actions: {},
      clients: {},
      modules: { 'ui#Label': Label, 'ui#Wrapper': Wrapper },
    };
    const markup = renderToStaticMarkup(renderTree(full.tree, registry));

    expect(markup).toBe(
      '<main><section>child captiondetail caption<b>child</b></section><b>direct</b></main>',
    );
    expect(renderToStaticMarkup(renderTree(picked.tree, registry))).toBe(markup);
    expect(JSON.stringify(full.tree)).toContain('unused caption');
    expect(JSON.stringify(picked.tree)).not.toContain('unused caption');
  });
});
