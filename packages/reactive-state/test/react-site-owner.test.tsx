// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { Children, isValidElement, type ReactElement, type ReactNode, useId } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { type ClientPartProps, type Live, LiveContext } from '../src/react/state.ts';
import { ViewController, type ViewHost } from '../src/runtime/view.ts';
import { frameAt } from './support/page.ts';

const siblings = [
  { kind: 'fixed slot', html: '<aside>fixed</aside>', before: 'fixed', after: 'fixed' },
  { kind: 'local counter', html: '<button>0</button>', before: '0', after: '1' },
  { kind: 'two sites', html: '<button>0</button>', before: '0', after: '1' },
] as const;
type BoardSibling = (typeof siblings)[number]['kind'];

async function compileBoard(tests: string, board: BoardSibling) {
  const root = await mkdtemp(path.join(tests, '.site-owner-'));
  onTestFinished(async () => rm(root, { force: true, recursive: true }));
  const srcDir = path.join(root, 'src');
  const outDir = path.join(root, 'out');
  await mkdir(srcDir);
  await writeFile(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
  );
  await writeFile(
    path.join(srcDir, 'child.reactive.tsx'),
    'export default function Child({id}: {id: string}) { return <aside>{id}</aside>; }',
  );
  await writeFile(
    path.join(srcDir, 'board.reactive.tsx'),
    [
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      ...(board === 'fixed slot' ? [] : ["import { useState } from 'react';"]),
      "import Child from '@/child.reactive';",
      'export default function Board() {',
      board === 'fixed slot'
        ? "  const [selected, setSelected] = useReactiveState<string>('first');"
        : "  const [selected, setSelected] = useReactiveState('first');",
      ...(board === 'two sites'
        ? ["  const [category, setCategory] = useReactiveState('side');"]
        : []),
      ...(board === 'fixed slot' ? [] : ['  const [count, setCount] = useState(0);']),
      '  return <section><h2>Board</h2><div>',
      board === 'fixed slot'
        ? '    <Child id="fixed" />'
        : '    <button onClick={() => setCount(count + 1)}>{count}</button>',
      '    <button onClick={() => setSelected("second")}>{selected}</button>',
      '    <Child id={selected} />',
      ...(board === 'two sites' ? ['    <Child id={category} />'] : []),
      '  </div></section>;',
      '}',
    ].join('\n'),
  );
  const compiled = compileApp({
    appDir: path.join(srcDir, 'app'),
    outDir,
    srcDir,
    share: false,
    shells: false,
  });
  const view = path.join(outDir, 'board.view.tsx');

  expect(compiled.refusals).toStrictEqual([]);
  expect(compiled.outputs.has(view)).toBe(true);

  writeOutputs(compiled.outputs, outDir);
  const { default: Board } = (await import(view)) as {
    default: (props: ClientPartProps) => ReactElement<{ children: ReactNode }>;
  };
  return { renderView: Board, view };
}

function Category() {
  const id = useId();
  return <aside id={id}>side</aside>;
}

function part(selected: string, board: BoardSibling): ClientPartProps['part'] {
  const other = board === 'two sites';
  return {
    instance: 'board',
    props: {},
    states: { selected: { value: 'first' }, ...(other && { category: { value: 'side' } }) },
    slots: board === 'fixed slot' ? { s0: <aside>fixed</aside> } : {},
    sites: {
      d0: { inputs: { selected }, content: <aside>{selected}</aside> },
      ...(other && { d1: { inputs: { category: 'side' }, content: <Category key="side" /> } }),
    },
  };
}

describe('the generated view of a site owner', () => {
  afterEach(cleanup);

  it.for(siblings)(
    'streams and hydrates the site owner ($kind)',
    async ({ kind: board, html: sibling, before, after }, { task }) => {
      const tests = path.dirname(task.file.filepath);
      const { renderView, view } = await compileBoard(tests, board);
      const probe = fileURLToPath(import.meta.resolve('./support/site-owner-flight.mjs'));
      execFileSync(process.execPath, ['--conditions=react-server', probe, board], {
        cwd: path.dirname(view),
        env: { ...process.env, NODE_ENV: 'production' },
        timeout: 15_000,
      });
      const initial = part('first', board);
      const children = Children.toArray(renderView({ part: initial }).props.children);
      const owner = children[1];

      expect({
        children: children.length,
        samePart: isValidElement<ClientPartProps>(owner) && owner.props.part === initial,
      }).toStrictEqual({ children: 2, samePart: true });

      const sites = new ViewController<ReactNode>('root:p1', {
        adopt: vi.fn(),
        refresh: vi.fn(),
        request: vi.fn<ViewHost<ReactNode>['request']>(),
        revoked: vi.fn(),
      });
      const ensure = vi.spyOn(sites, 'ensure');
      const commit = vi.spyOn(sites, 'commit');
      const live: Live = {
        frame: frameAt(1, {}),
        send: vi.fn(),
        session: undefined,
        sites,
        store: null,
      };
      function page(answer: ClientPartProps['part']): ReactElement {
        return <LiveContext value={live}>{renderView({ part: answer })}</LiveContext>;
      }
      const html = renderToString(page(initial));

      const container = document.createElement('div');
      container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
      document.body.append(container);
      const ui = within(container);
      const heading = ui.getByRole('heading', { name: 'Board' });
      const firstChild = ui.getByText(before);
      const button = ui.getByRole('button', { name: 'first' });
      const otherSite = ui.queryByText('side');
      const otherId = otherSite?.id;
      const other = board === 'two sites' ? `<aside id="${otherId ?? ''}">side</aside>` : '';

      expect(html).toBe(
        `<section><h2>Board</h2><div>${sibling}<button>first</button><aside>first</aside>${other}</div></section>`,
      );

      const onRecoverableError = vi.fn();
      const { rerender } = render(page(initial), { container, hydrate: true, onRecoverableError });

      const secondInput = board === 'two sites' ? { d1: { category: 'side' } } : {};

      expect(commit).toHaveBeenCalledExactlyOnceWith('board', {
        d0: { selected: 'first' },
        ...secondInput,
      });

      commit.mockClear();
      fireEvent.click(firstChild);

      expect({
        sameSibling: ui.getByText(after) === firstChild,
        siteCommits: commit.mock.calls,
        siteRequests: ensure.mock.calls,
      }).toStrictEqual({ sameSibling: true, siteCommits: [], siteRequests: [] });

      fireEvent.click(button);

      expect(ensure).toHaveBeenCalledWith('board', 'd0', { selected: 'second' });

      await act(() => {
        rerender(page(part('second', board)));
        sites.show(frameAt(2, {}));
        return Promise.resolve();
      });

      expect({
        idOfOtherSite: ui.queryByText('side')?.id,
        requestedSites: [...new Set(ensure.mock.calls.map(([, site]) => site))],
        sameButton: ui.getByRole('button', { name: 'second' }) === button,
        sameHeading: ui.getByRole('heading', { name: 'Board' }) === heading,
        sameOtherSite: ui.queryByText('side') === otherSite,
        sameSibling: ui.getByText(after) === firstChild,
        siteText: button.nextElementSibling?.textContent,
      }).toStrictEqual({
        idOfOtherSite: otherId,
        requestedSites: ['d0'],
        sameButton: true,
        sameHeading: true,
        sameOtherSite: true,
        sameSibling: true,
        siteText: 'second',
      });
      expect(commit).toHaveBeenCalledWith('board', { d0: { selected: 'second' }, ...secondInput });
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );
});
