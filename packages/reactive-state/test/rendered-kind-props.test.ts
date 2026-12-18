import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { rendered, SCOPE } from '../src/authority/tree.ts';
import { type Elements, renderTree } from '../src/next/render.ts';
import {
  type ComponentProgram,
  moduleRef,
  PROTOCOL_VERSION,
  type Rendered,
} from '../src/program.ts';
import { over, UNREAD_BACK_ENDS, type UnreadBackEnd } from './support/back-ends.ts';

const BUILD = 'b_rendered_kind_props';
const ROOT = 'components/kind-props';
const VIEW = 'views/kind-props';

function Display({ payload }: { readonly payload: unknown }): ReactNode {
  return createElement('pre', null, JSON.stringify(payload));
}

function Echo({ payload }: { readonly payload: ReactNode }): ReactNode {
  return payload;
}

const ELEMENTS: Elements = {
  actions: {},
  build: BUILD,
  clients: {},
  modules: { [`${VIEW}#Display`]: Display, [`${VIEW}#Echo`]: Echo },
};

/**
 * The real authority carries a program's ordinary element or module prop: an authority of a
 * database of no table, and one that follows the test application's tables in D1.
 */
async function renderProp({ open }: UnreadBackEnd, payload: unknown, target = 'module') {
  const program: ComponentProgram = {
    buildId: BUILD,
    component: ROOT,
    evaluate: (_props, $) =>
      $.h(target === 'element' ? 'div' : moduleRef(VIEW, 'Display'), { payload }),
    protocolVersion: PROTOCOL_VERSION,
    shareable: true,
    updaters: {},
    writable: [],
  };
  const engine = await open({ buildId: BUILD, programs: [program] });
  const { sessionId } = await engine.login('alice');
  return engine.render(sessionId, { build: BUILD, component: ROOT, props: {} });
}

const AMBIGUOUS = [
  { name: 'shared direct module prop', value: { kind: 'shared' } },
  { name: 'deferred direct module prop', value: { kind: 'deferred' } },
  { name: 'shared nested record prop', value: { nested: { kind: 'shared' } } },
  { name: 'deferred nested array prop', value: { nested: [{ kind: 'deferred' }] } },
  { name: 'shared direct element prop', target: 'element', value: { kind: 'shared' } },
  { name: 'deferred direct element prop', target: 'element', value: { kind: 'deferred' } },
];

describe('ordinary props shaped as rendered nodes', () => {
  it.each(over(UNREAD_BACK_ENDS, AMBIGUOUS))(
    'refuses $row.name before the host receives it, of $backEnd.name',
    async ({ backEnd, row: { target, value } }) => {
      await expect(renderProp(backEnd, value, target)).rejects.toThrow(
        'reads as something rendered',
      );
    },
  );

  it.each(over(UNREAD_BACK_ENDS, ['element', 'action']))(
    'keeps refusing an already reserved $row kind, of $backEnd.name',
    async ({ backEnd, row: kind }) => {
      await expect(renderProp(backEnd, { nested: [{ kind }] })).rejects.toThrow(
        'reads as something rendered',
      );
    },
  );

  it.each(over(UNREAD_BACK_ENDS, ['shared-record', 'deferred-record']))(
    'carries an ordinary $row data kind intact, of $backEnd.name',
    async ({ backEnd, row: kind }) => {
      const value = { kind, nested: [{ kind: 'ordinary', text: 'kept' }] };
      const result = await renderProp(backEnd, value);

      expect(renderToStaticMarkup(renderTree(result.tree, ELEMENTS))).toBe(
        `<pre>${JSON.stringify(value).replaceAll('"', '&quot;')}</pre>`,
      );
    },
  );

  it('keeps an actual rendered child in a module prop', () => {
    const tree = rendered(
      SCOPE.h(moduleRef(VIEW, 'Echo'), { payload: SCOPE.h('strong', null, 'native child') }),
    );

    expect(renderToStaticMarkup(renderTree(tree as Rendered, ELEMENTS))).toBe(
      '<strong>native child</strong>',
    );
  });

  it.each([
    { kind: 'shared', message: /Cannot read properties/u },
    { kind: 'deferred', message: /defer none/u },
  ])('the real host interprets forged $kind JSON as a node', ({ kind, message }) => {
    const tree: Rendered = {
      children: [],
      key: null,
      kind: 'module',
      module: VIEW,
      name: 'Display',
      props: { payload: { kind } },
    };

    expect(() => renderTree(tree, ELEMENTS)).toThrow(message);
  });
});
