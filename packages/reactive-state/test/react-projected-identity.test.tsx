// @vitest-environment jsdom
import path from 'node:path';

import { cleanup, fireEvent, render } from '@testing-library/react';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { type Elements, renderTree } from '../src/next/render.ts';
import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

const PACKAGE = path.resolve(import.meta.dirname, '..');
const FIELD = '<label><input/><button onClick={() => setOpen(!open)}>Toggle</button></label>';
const FRAGMENT = `<>${FIELD}</>`;

function panel(open: string, closed: string, prefix = 'X') {
  return [
    "import { useState, Fragment as Wrapper } from 'react';",
    'export default function Panel() {',
    'const [open, setOpen] = useState(false);',
    `if (open) return <div>${prefix}${open}</div>;`,
    `return <div>${prefix}${closed}</div>;`,
    '}',
  ].join('\n');
}

const SOURCES = {
  sibling: panel(FRAGMENT, FIELD),
  alias: panel(`<Wrapper>${FIELD}</Wrapper>`, FIELD),
  expression: panel(`{open && ${FRAGMENT}}`, FIELD),
  nested: panel(`<>${FRAGMENT}</>`, FRAGMENT, ''),
  only: panel(FRAGMENT, FIELD, ''),
};

async function compiled(app: Application, authority: boolean) {
  const build = compileApp({ authority, srcDir: app.src, appDir: app.appDir, outDir: app.out });

  expect(build.refusals).toStrictEqual([]);

  writeOutputs(build.outputs, app.out);
  if (!authority)
    return async (name: string) => {
      const { default: root } = (await import(path.join(app.out, `${name}.root.tsx`))) as {
        default: (props: Record<string, never>) => Promise<ReactElement>;
      };
      return root({});
    };
  const { elements } = (await import(path.join(app.out, 'elements.ts'))) as { elements: Elements };
  return (name: string) => {
    return renderTree(
      { component: name, key: 'form', kind: 'client', part: { props: {}, states: {}, slots: {} } },
      elements,
    );
  };
}

/** Visit both branches without rerendering from the server. */
function toggled(node: ReactNode) {
  const view = render(node);
  const toggle = (text: string) => {
    const input = view.getByRole('textbox');
    fireEvent.change(input, { target: { value: text } });
    fireEvent.click(view.getByRole('button'));
    const next = view.getByRole('textbox') as HTMLInputElement;
    return { reused: next === input, value: next.value };
  };
  const result = [toggle('first'), toggle('second')];
  view.unmount();
  return result;
}

describe('component identity at projected returns', () => {
  afterEach(cleanup);

  it.for([true, false])(
    'keeps the original input lifetime on both branch changes, authority %s',
    async (authority) => {
      const files = Object.fromEntries(
        Object.entries(SOURCES).map(([name, source]) => [`${name}.reactive.tsx`, source]),
      );
      const app = await noAuthorityApp(PACKAGE, files);
      try {
        const page = await compiled(app, authority);
        for (const name of Object.keys(SOURCES)) {
          const { default: Panel } = (await import(path.join(app.src, `${name}.reactive.tsx`))) as {
            default: ComponentType;
          };
          const expected = toggled(<Panel />);

          expect
            .soft({ name, toggles: toggled(await page(name)) })
            .toStrictEqual({ name, toggles: expected });
        }
      } finally {
        await removed(app);
      }
    },
  );
});
