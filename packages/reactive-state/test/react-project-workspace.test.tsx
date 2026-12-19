// @vitest-environment jsdom
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { type ComponentType, Suspense } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { type ClientPartProps, LiveContext } from '../src/react/state.ts';
import { deferred, frameAt } from './support/page.ts';

const workspace = 'components/project-workspace';
const filterState = 'useTodoFilter#0.filter';
const panelState = 'useTodoPanels#0.panels';
const first = { panelId: 'left', todoId: 'task' };
const second = { panelId: 'right', todoId: 'task' };

async function stockWorkspace(testFile: string): Promise<ComponentType<ClientPartProps>> {
  const file = createRequire(testFile).resolve(
    '../../../fixtures/next-project-todo/.reactive/components/project-workspace.view.tsx',
  );
  const { default: Workspace } = (await import(file)) as {
    default: ComponentType<ClientPartProps>;
  };
  return Workspace;
}

/** Compile the same fixture with an occupied view path to obtain its original full Client Component. */
async function fullClient(testFile: string): Promise<ComponentType<ClientPartProps>> {
  const root = await mkdtemp(path.join(path.dirname(testFile), '.workspace-'));
  onTestFinished(async () => rm(root, { force: true, recursive: true }));
  const require = createRequire(testFile);
  const fixture = path.dirname(require.resolve('../../../fixtures/next-project-todo/package.json'));
  const srcDir = path.join(root, 'src');
  const outDir = path.join(root, '.reactive');
  await cp(path.join(fixture, 'src'), srcDir, { recursive: true });
  await writeFile(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
  );
  await mkdir(path.join(outDir, 'components'), { recursive: true });
  const viewFile = path.join(outDir, `${workspace}.view.tsx`);
  await writeFile(viewFile, 'export {};');
  const compiled = compileApp({
    appDir: path.join(srcDir, 'app'),
    outDir,
    srcDir,
    share: false,
    shells: false,
  });

  expect(compiled.refusals).toStrictEqual([]);
  expect(compiled.outputs.has(viewFile)).toBe(false);

  writeOutputs(compiled.outputs, outDir);
  const file = path.join(outDir, `${workspace}.client.tsx`);
  const { default: Client } = (await import(file)) as { default: ComponentType<ClientPartProps> };
  return Client;
}

function part(panels: (typeof first)[], result: string): ClientPartProps['part'] {
  return {
    instance: 'workspace',
    props: { choices: [{ id: 'task', title: 'Task' }] },
    states: { [filterState]: { value: 'all' }, [panelState]: { value: panels } },
    slots: { s0: <p>Project summary</p> },
    sites: {
      d0: { inputs: { [filterState]: 'all' }, content: <p>{result}</p> },
      d1: {
        inputs: { [panelState]: panels },
        items: panels.map((item) => {
          const content = <p>Details for {item.panelId}</p>;
          return { key: item.panelId, item, content };
        }),
      },
    },
  };
}

function panelOf(details: HTMLElement): HTMLElement {
  const panel = details.closest('article');
  if (panel === null)
    throw new Error('The workspace must render each keyed detail inside a panel.');
  return panel;
}

describe('hydration of the generated project workspace', () => {
  afterEach(cleanup);

  it('retains the workspace DOM, disclosure and panel drafts when its sites refresh', async ({
    task,
  }) => {
    const Workspace = await stockWorkspace(task.file.filepath);
    const Original = await fullClient(task.file.filepath);
    const initial = part([first, second], 'Initial results');
    const html = renderToString(<Workspace part={initial} />);

    expect(html).toBe(renderToString(<Original part={initial} />));

    const container = document.createElement('div');
    const sent = new DOMParser().parseFromString(html, 'text/html');
    container.append(...sent.body.childNodes);
    document.body.append(container);
    const ui = within(container);
    const section = ui.getByTestId('workspace');
    const memo = ui.getByTestId<HTMLTextAreaElement>('workspace-memo');
    const disclosure = within(ui.getByTestId('disclosure')).getByRole('button', { expanded: true });
    const panel = panelOf(ui.getByText('Details for left'));
    const panelMemo = within(panel).getByTestId<HTMLTextAreaElement>('panel-memo');
    const onRecoverableError = vi.fn();
    const { rerender } = render(<Workspace part={initial} />, {
      container,
      hydrate: true,
      onRecoverableError,
    });

    fireEvent.change(memo, { target: { value: 'Workspace draft' } });
    fireEvent.change(panelMemo, { target: { value: 'Left panel draft' } });
    fireEvent.click(disclosure);
    rerender(<Workspace part={part([second, first], 'Refreshed results')} />);

    expect(ui.getByTestId('workspace')).toBe(section);
    expect(ui.getByTestId('workspace-memo')).toBe(memo);
    expect({
      workspaceDraft: memo.value,
      panelDraft: panelMemo.value,
      sameDisclosure:
        within(ui.getByTestId('disclosure')).getByRole('button', { expanded: false }) ===
        disclosure,
      summaryHidden: ui.getByText('Project summary').parentElement?.hidden,
    }).toStrictEqual({
      workspaceDraft: 'Workspace draft',
      panelDraft: 'Left panel draft',
      sameDisclosure: true,
      summaryHidden: true,
    });
    expect(ui.getAllByTestId('panel').at(-1)).toBe(panel);
    expect(within(panel).getByTestId('panel-memo')).toBe(panelMemo);
    expect(ui.getByText('Refreshed results')).toBeDefined();
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('restores the memo on a context-only refresh and starts fresh with a new workspace key', async ({
    task,
  }) => {
    const Workspace = await stockWorkspace(task.file.filepath);
    const initial = part([first], 'Initial results');
    const same = <Workspace key="same" part={initial} />;
    const send = vi.fn();
    function page(revision: number, owner = same) {
      return (
        <LiveContext
          value={{ frame: frameAt(revision, {}), send, session: 'alice', sites: null, store: null }}
        >
          <form>{owner}</form>
        </LiveContext>
      );
    }
    const { container, rerender } = render(page(1));
    const ui = within(container);
    const memo = ui.getByTestId<HTMLTextAreaElement>('workspace-memo');
    fireEvent.change(memo, { target: { value: 'Draft' } });
    memo.defaultValue = 'Reset';
    const form = memo.form;
    assert.isNotNull(form);
    form.reset();

    expect(memo.value).toBe('Reset');

    rerender(page(2));

    expect(ui.getByTestId('workspace-memo')).toBe(memo);
    expect(memo.value).toBe('Draft');

    rerender(page(3, <Workspace key="replacement" part={initial} />));
    const replacement = ui.getByTestId<HTMLTextAreaElement>('workspace-memo');

    expect(replacement).not.toBe(memo);
    expect(replacement.value).toBe('');
    expect(send).not.toHaveBeenCalled();
  });

  it('retries the first descriptor before reading the panels and retains the committed draft', async ({
    task,
  }) => {
    const Workspace = await stockWorkspace(task.file.filepath);
    const initial = part([first], 'Initial results');
    const pending = deferred<undefined>();
    let held = true;
    const filter = vi.fn(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- Suspend evaluation inside localOf, before the filter hook runs.
      if (held) throw pending.promise;
      return { value: 'all' };
    });
    const panels = vi.fn(() => ({ value: [first] }));
    const next = {
      ...initial,
      states: {
        get [filterState]() {
          return filter();
        },
        get [panelState]() {
          return panels();
        },
      },
    };
    function page(value: ClientPartProps['part']) {
      return (
        <Suspense fallback={<p>Waiting for filter</p>}>
          <Workspace part={value} />
        </Suspense>
      );
    }
    const { container, rerender } = render(page(initial));
    const ui = within(container);
    const memo = ui.getByTestId<HTMLTextAreaElement>('workspace-memo');
    fireEvent.change(memo, { target: { value: 'Draft before retry' } });

    rerender(page(next));

    expect(ui.getByText('Waiting for filter')).toBeDefined();
    expect(filter).toHaveBeenCalledWith();
    expect(panels).not.toHaveBeenCalled();

    await act(async () => {
      held = false;
      pending.resolve(undefined);
      await pending.promise;
    });

    expect(panels).toHaveBeenCalledWith();
    expect(ui.queryByText('Waiting for filter')).toBeNull();
    expect(ui.getByTestId('workspace-memo')).toBe(memo);
    expect(memo.value).toBe('Draft before retry');
  });

  it('reports an absent filter descriptor before reading the next hook input', async ({ task }) => {
    const Workspace = await stockWorkspace(task.file.filepath);
    const panels = vi.fn(() => ({ value: [first] }));
    const missing = {
      ...part([first], 'Initial results'),
      states: {
        get [panelState]() {
          return panels();
        },
      },
    };

    expect(() => renderToString(<Workspace part={missing} />)).toThrow(
      `The authority rendered no local state "${filterState}"`,
    );
    expect(panels).not.toHaveBeenCalled();
  });
});
