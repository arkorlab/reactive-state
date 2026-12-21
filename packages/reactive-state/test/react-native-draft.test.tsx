// @vitest-environment jsdom
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { type Elements, renderTree } from '../src/next/render.ts';
import type { ClientPart, Rendered } from '../src/program.ts';
import { LiveRoot, type LiveRootProps } from '../src/react/index.tsx';
import type { ClientPartProps } from '../src/react/state.ts';
import { resetPage } from '../src/runtime/page.ts';
import { deferred, FakeEventSource, forgetSources, frameAt } from './support/page.ts';

vi.mock(import('next/navigation'), () => ({ useRouter: () => ({ refresh: vi.fn() }) as never }));

const TITLE = 'todos:t1:title';
const COMPLETED = 'todos:t1:completed';
const part: ClientPart = {
  props: {},
  slots: {},
  states: {
    completed: { field: COMPLETED },
    title: { binding: 'binding:title', field: TITLE, set: 'u_set_title' },
  },
};

async function compiledEditor(
  file: string,
): Promise<{ elements: Elements; View: Elements['clients'][string] }> {
  const tests = path.dirname(file);
  const require = createRequire(file);
  const root = await mkdtemp(path.join(tests, '.native-draft-'));
  onTestFinished(async () => rm(root, { force: true, recursive: true }));
  const srcDir = path.join(root, 'src');
  const outDir = path.join(root, 'out');
  await mkdir(srcDir);
  await writeFile(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
  );
  // No database module: the compile reads the draft's binding of a row by its import of `@/db`,
  // and writes the same views of none as of the test application's.
  await copyFile(
    require.resolve('./support/draft.reactive.tsx'),
    path.join(srcDir, 'draft.reactive.tsx'),
  );
  const compiled = compileApp({ srcDir, outDir, appDir: path.join(srcDir, 'app') });

  expect(compiled.refusals).toStrictEqual([]);
  expect(compiled.outputs.get(path.join(outDir, 'draft.view.tsx'))).toContain('&amp; status');
  expect(compiled.outputs.get(path.join(outDir, 'draft.client.tsx'))).not.toContain('&amp; status');

  writeOutputs(compiled.outputs, outDir);
  const { elements } = (await import(path.join(outDir, 'elements.ts'))) as { elements: Elements };
  const View = elements.clients['draft'];
  if (View === undefined) throw new Error('Missing draft component');
  return { elements, View };
}

function hydrateEditor(first: ReactElement): (page: ReactElement) => void {
  const container = document.createElement('div');
  const sent = new DOMParser().parseFromString(renderToString(first), 'text/html');
  container.append(...sent.body.childNodes);
  const heading = within(container).getByRole('heading', { name: 'Draft title & status' });
  const textbox = within(container).getByRole<HTMLInputElement>('textbox', { name: 'Draft' });

  const section = heading.parentElement;

  expect([
    section?.firstElementChild?.textContent,
    section?.lastElementChild?.textContent,
  ]).toStrictEqual(['Editor tools', 'Archive']);
  expect(heading.textContent).toBe('Draft title & status');
  expect(textbox.value).toBe('Original');

  document.body.append(container);
  const onRecoverableError = vi.fn();
  const { rerender } = render(first, { container, hydrate: true, onRecoverableError });

  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(textbox);

  return rerender;
}

describe('hydration of generated editor views', () => {
  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it('hydrates the member labels and writes with the refreshed membership binding and updater', async ({
    task,
  }) => {
    const require = createRequire(task.file.filepath);
    const file =
      require.resolve('../../../fixtures/next-project-todo/.reactive/components/member-editor.view.tsx');
    const { default: renderMember } = (await import(file)) as {
      default: (props: ClientPartProps) => ReactElement<{ children: ReactNode }>;
    };
    vi.stubGlobal('EventSource', FakeEventSource);
    const pending = deferred<Awaited<ReturnType<LiveRootProps['update']>>>();
    const update = vi.fn<LiveRootProps['update']>(() => pending.promise);
    const view = vi.fn<LiveRootProps['view']>();
    const ids = ['', 'member<&>'];
    const memberPart = (id: string, revision: number) => {
      return {
        props: { id },
        slots: {},
        states: {
          canEdit: {
            binding: `binding:${id}:${String(revision)}`,
            field: `member:${id}:${String(revision)}`,
            set: `setCanEdit:${String(revision)}`,
          },
        },
      };
    };
    const MemberEditor = renderMember;
    const page = (revision: number) => {
      const parts = ids.map((id) => memberPart(id, revision));
      const fields = Object.fromEntries(
        parts.map((entry) => [entry.states.canEdit.field, revision === 2 && entry.props.id !== '']),
      );
      const members = parts.map((entry) => <MemberEditor key={entry.props.id} part={entry} />);
      return (
        <LiveRoot
          events="/events"
          frame={frameAt(revision, fields)}
          session="alice"
          update={update}
          view={view}
        >
          {members}
        </LiveRoot>
      );
    };
    const partForLabel = memberPart('member<&>', 1);
    const label = renderMember({ part: partForLabel });
    const clientProps = Children.toArray(label.props.children).flatMap((child) =>
      isValidElement(child) ? [child.props] : [],
    );

    expect(clientProps).toStrictEqual([{ states: partForLabel.states }]);

    const container = document.createElement('div');
    const sent = new DOMParser().parseFromString(renderToString(page(1)), 'text/html');
    container.append(...sent.body.childNodes);
    const member = within(container).getByRole<HTMLInputElement>('checkbox', {
      checked: false,
      name: 'member<&> の編集権限',
    });
    const other = within(container).getByRole<HTMLInputElement>('checkbox', { name: 'の編集権限' });
    document.body.append(container);
    const onRecoverableError = vi.fn();
    const { rerender } = render(page(1), { container, hydrate: true, onRecoverableError });

    expect(onRecoverableError).not.toHaveBeenCalled();

    rerender(page(2));

    expect(screen.getByLabelText('member<&> の編集権限')).toBe(member);
    expect(screen.getByLabelText('の編集権限')).toBe(other);
    expect(member.checked).toBe(true);

    fireEvent.click(screen.getByText('member<&> の編集権限', { selector: 'label' }));

    expect([member.checked, other.checked]).toStrictEqual([false, false]);
    expect(view).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledExactlyOnceWith({
      binding: 'binding:member<&>:2',
      operationId: expect.any(String) as unknown,
      updaterId: 'setCanEdit:2',
      value: false,
    });
  });

  it('passes only states to the editor and requires an own entry for each fixed slot', async ({
    task,
  }) => {
    const { View } = await compiledEditor(task.file.filepath);
    const renderView = View as (props: ClientPartProps) => ReactElement<{ children: ReactNode }>;
    const section = renderView({
      part: { props: {}, slots: { s0: 'Tools', s1: 'Commands' }, states: part.states },
    });
    const clients = Children.toArray(section.props.children).flatMap((child) =>
      isValidElement(child) && typeof child.type === 'function' ? [child.props] : [],
    );

    expect(clients).toStrictEqual([{ states: part.states }]);

    const inherited = Object.create({ s1: 'Archive' }) as Record<string, ReactNode>;
    inherited['s0'] = null;

    for (const slots of [{ s0: null }, inherited]) {
      expect(() =>
        renderToString(<View part={{ props: {}, slots, states: part.states }} />),
      ).toThrow(/no slot "s1"/u);
    }
  });

  it('hydrates the extracted editor, keeps its draft across frames and saves it', async ({
    task,
  }) => {
    const { elements } = await compiledEditor(task.file.filepath);

    vi.stubGlobal('EventSource', FakeEventSource);
    const pending = deferred<Awaited<ReturnType<LiveRootProps['update']>>>();
    const update = vi.fn<LiveRootProps['update']>(() => pending.promise);
    const view = vi.fn<LiveRootProps['view']>();
    const page = (frame: LiveRootProps['frame'], commands: Rendered) => {
      const current = {
        ...part,
        slots: {
          s0: { children: ['Editor tools'], key: null, kind: 'element', props: {}, type: 'aside' },
          s1: commands,
        },
      } satisfies ClientPart;
      return (
        <LiveRoot events="/events" frame={frame} session="alice" update={update} view={view}>
          {renderTree(
            { component: 'draft', key: 'editor', kind: 'client', part: current },
            elements,
          )}
        </LiveRoot>
      );
    };

    const archive: Rendered = {
      children: ['Archive'],
      key: null,
      kind: 'element',
      props: { type: 'button' },
      type: 'button',
    };
    const rerender = hydrateEditor(
      page(frameAt(1, { [COMPLETED]: false, [TITLE]: 'Original' }), archive),
    );
    const textbox = screen.getByRole<HTMLInputElement>('textbox', { name: 'Draft' });
    const toggle = screen.getByRole('button', { name: 'Toggle help' });
    const expectEditor = (helpShown: boolean, command: string | null) => {
      const commands = screen.queryAllByRole('button', { name: /^(?:Archive|Restore)$/u });

      expect(commands.map((button) => button.textContent)).toStrictEqual(
        command === null ? [] : [command],
      );
      expect(screen.queryByText('Save the edited title.') !== null).toBe(helpShown);
      expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(textbox);
      expect(textbox.value).toBe('My edit');
    };

    fireEvent.change(textbox, { target: { value: 'My edit' } });
    fireEvent.click(toggle);

    expectEditor(true, 'Archive');

    const remote = { [COMPLETED]: true, [TITLE]: 'Remote edit' };
    rerender(page(frameAt(2, remote), { ...archive, children: ['Restore'] }));

    expect(screen.getByRole('status').textContent).toBe('Done: Remote edit');

    expectEditor(true, 'Restore');

    rerender(page(frameAt(3, remote), null));

    expectEditor(true, null);

    fireEvent.click(toggle);

    expectEditor(false, null);

    expect(update).not.toHaveBeenCalled();
    expect(view).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(update).toHaveBeenCalledExactlyOnceWith({
      binding: 'binding:title',
      operationId: expect.any(String) as unknown,
      updaterId: 'u_set_title',
      value: 'My edit',
    });
    expect(screen.getByRole('status').textContent).toBe('Done: My edit');
  });
});
