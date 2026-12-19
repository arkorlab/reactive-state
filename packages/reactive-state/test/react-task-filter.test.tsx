// @vitest-environment jsdom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { cleanup, fireEvent, render, within } from '@testing-library/react';
import type { ComponentType } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import type { ClientPartProps } from '../src/react/state.ts';

async function dynamicClassView(testFile: string): Promise<string> {
  const root = await mkdtemp(path.join(path.dirname(testFile), '.task-filter-'));
  onTestFinished(async () => rm(root, { force: true, recursive: true }));
  const srcDir = path.join(root, 'src');
  const outDir = path.join(root, '.reactive');
  await mkdir(srcDir);
  await writeFile(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
  );
  await writeFile(
    path.join(srcDir, 'task-filter.reactive.tsx'),
    [
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      'export default function TaskFilter({ initial }: { initial: readonly { id: string; title: string; done: boolean }[] }) {',
      '  const [all] = useReactiveState(initial);',
      '  const [hide, change] = useReactiveState(false);',
      '  const shown = hide ? all.filter(row => !row.done) : all;',
      '  return <section className="filter">',
      '    <label><input type="checkbox" checked={hide} onChange={e => change(e.currentTarget.checked)} /> Hide done</label>',
      '    <ul className={hide ? "compact" : ""}>{shown.map(row => <li key={row.id}>{row.title}</li>)}</ul>',
      '  </section>;',
      '}',
    ].join('\n'),
  );
  const compiled = compileApp({ appDir: path.join(srcDir, 'app'), srcDir, outDir, share: false });

  expect(compiled.refusals).toStrictEqual([]);

  writeOutputs(compiled.outputs, outDir);
  return path.join(outDir, 'task-filter.view.tsx');
}

const fixtures = ['next-reactive-d1', 'next-reactive-drizzle', 'dynamic class'];

describe.each(fixtures)('%s task filter', (fixture) => {
  afterEach(cleanup);

  it('hydrates the filter, toggles without rereading the rows and keeps keyed rows through refresh and reset', async ({
    task,
  }) => {
    const require = createRequire(task.file.filepath);
    const dynamicClass = fixture === 'dynamic class';
    const file = dynamicClass
      ? await dynamicClassView(task.file.filepath)
      : require.resolve(`../../../fixtures/${fixture}/.reactive/reactive/task-filter.view.tsx`);
    const { default: TaskFilter } = (await import(file)) as {
      default: ComponentType<ClientPartProps>;
    };
    const rows = [
      { id: 'a', title: 'Write', done: false },
      { id: 'b', title: 'Review', done: true },
    ];
    const readRows = vi.fn((value: typeof rows) => ({ value }));
    const page = (value: typeof rows) => {
      const states = {
        get all() {
          return readRows(value);
        },
      };
      return (
        <form>
          <TaskFilter part={{ props: {}, slots: {}, states }} />
          <button type="reset">Reset</button>
        </form>
      );
    };
    const container = document.createElement('div');
    const sent = new DOMParser().parseFromString(renderToString(page(rows)), 'text/html');
    container.append(...sent.body.childNodes);
    const ui = within(container);
    const checkbox = ui.getByRole<HTMLInputElement>('checkbox', {
      name: 'Hide done',
      checked: false,
    });
    const list = ui.getByRole('list');
    const section = checkbox.closest('section.filter');
    const visibleRows = () => {
      return within(list)
        .getAllByRole('listitem')
        .map((row) => row.textContent);
    };

    expect({
      rows: visibleRows(),
      insideSection: section === list.parentElement,
      listClass: list.className,
    }).toStrictEqual({ rows: ['Write', 'Review'], insideSection: true, listClass: '' });

    const firstRow = within(list).getByText('Write');

    document.body.append(container);
    const onRecoverableError = vi.fn();
    const { rerender } = render(page(rows), { container, hydrate: true, onRecoverableError });

    expect(ui.getByRole('checkbox', { name: 'Hide done' })).toBe(checkbox);

    readRows.mockClear();
    fireEvent.click(checkbox);

    const filteredClass = dynamicClass ? 'compact' : '';

    expect([visibleRows(), list.className, readRows.mock.calls]).toStrictEqual([
      ['Write'],
      filteredClass,
      [],
    ]);

    const refreshed = [...rows, { id: 'c', title: 'Publish', done: false }];
    rerender(page(refreshed));

    expect({
      rows: visibleRows(),
      checked: checkbox.checked,
      keepsSection: ui.getByRole('list').parentElement === section,
      readsRefreshedRows: readRows.mock.calls.length > 0,
    }).toStrictEqual({
      rows: ['Write', 'Publish'],
      checked: true,
      keepsSection: true,
      readsRefreshedRows: true,
    });

    fireEvent.click(ui.getByRole('button', { name: 'Reset' }));

    expect([checkbox.checked, list.className]).toStrictEqual([false, filteredClass]);

    rerender(page([...refreshed]));

    expect({
      keptCheckbox: ui.getByRole('checkbox', { name: 'Hide done', checked: true }) === checkbox,
      keptList: ui.getByRole('list') === list,
      listClass: list.className,
    }).toStrictEqual({ keptCheckbox: true, keptList: true, listClass: filteredClass });

    const published = within(list).getByText('Publish');
    rerender(page(refreshed.toReversed()));

    expect({
      rows: visibleRows(),
      keptWrite: within(list).getByText('Write') === firstRow,
      keptPublish: within(list).getByText('Publish') === published,
      hydrationErrors: onRecoverableError.mock.calls,
    }).toStrictEqual({
      rows: ['Publish', 'Write'],
      keptWrite: true,
      keptPublish: true,
      hydrationErrors: [],
    });

    readRows.mockClear();
    fireEvent.click(checkbox);

    expect([visibleRows(), list.className, readRows.mock.calls]).toStrictEqual([
      ['Publish', 'Review', 'Write'],
      '',
      [],
    ]);
  });
});
