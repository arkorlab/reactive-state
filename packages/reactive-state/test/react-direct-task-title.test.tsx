// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, assert, describe, expect, it, vi } from 'vitest';

import { type Elements, renderTree } from '../src/next/render.ts';
import type { Frame, RenderedClient } from '../src/program.ts';
import { LiveRoot, type LiveRootProps } from '../src/react/index.tsx';
import { page, resetPage } from '../src/runtime/page.ts';
import {
  deferred,
  FakeEventSource,
  forgetSources,
  frameAt,
  opened,
  receipt,
} from './support/page.ts';

vi.mock(import('next/navigation'), () => ({ useRouter: () => ({ refresh: vi.fn() }) as never }));

const fields = { 'a:done': false, 'a:title': 'First', 'b:done': true, 'b:title': 'Second' };

function row(id: string): RenderedClient {
  return {
    component: 'reactive/task-title',
    key: id,
    kind: 'client',
    part: {
      props: {},
      slots: {},
      states: {
        done: { field: `${id}:done`, binding: `${id}:done-binding`, set: 'setDone' },
        title: { field: `${id}:title`, binding: `${id}:title-binding`, set: 'setTitle' },
      },
    },
  };
}

async function fixture(file: string, name: string) {
  const registry = createRequire(file).resolve(`../../../fixtures/${name}/.reactive/elements.ts`);
  const { elements } = (await import(registry)) as { elements: Elements };
  const update = vi.fn<LiveRootProps['update']>();
  const view = vi.fn<LiveRootProps['view']>();
  function form(ids: readonly string[]) {
    return (
      <form aria-label="Tasks">
        {renderTree(
          ids.map((id) => row(id)),
          elements,
        )}
      </form>
    );
  }
  function root(frame: Frame, ids = ['a', 'b']) {
    return (
      <LiveRoot events="/events" frame={frame} session="alice" update={update} view={view}>
        {form(ids)}
      </LiveRoot>
    );
  }
  return { form, root, update, view };
}

describe.each(['next-reactive-d1', 'next-reactive-drizzle'])(
  '%s registered task title client',
  (name) => {
    afterEach(() => {
      cleanup();
      resetPage();
      forgetSources();
      vi.unstubAllGlobals();
    });

    it.each([
      ['generated', 'just the authorized states'],
      ['shadow', 'the full part for the same-stem client'],
    ])('sends the %s Flight reference with %s on each keyed row', (variant) => {
      const probe = fileURLToPath(import.meta.resolve('./support/registered-client-flight.mjs'));

      expect(() => {
        return execFileSync(process.execPath, ['--conditions=react-server', probe, name, variant], {
          env: { ...process.env, NODE_ENV: 'production' },
          timeout: 15_000,
        });
      }).not.toThrow();
    });

    it('hydrates the keyed controls and restores the reset checkbox when the title changes', async ({
      task,
    }) => {
      vi.stubGlobal('EventSource', FakeEventSource);
      const { root, update } = await fixture(task.file.filepath, name);
      const done = deferred<Awaited<ReturnType<LiveRootProps['update']>>>();
      const title = deferred<Awaited<ReturnType<LiveRootProps['update']>>>();
      update.mockReturnValueOnce(done.promise).mockReturnValueOnce(title.promise);
      const initial = root(frameAt(1, fields));
      const container = document.createElement('div');
      container.append(
        ...new DOMParser().parseFromString(renderToString(initial), 'text/html').body.childNodes,
      );
      document.body.append(container);
      const ui = within(container);
      const check = ui.getByRole<HTMLInputElement>('checkbox', { name: 'Done', checked: false });
      const first = ui.getByDisplayValue<HTMLInputElement>('First');
      const second = ui.getByDisplayValue<HTMLInputElement>('Second');
      const onRecoverableError = vi.fn();
      const { rerender } = render(initial, { container, hydrate: true, onRecoverableError });
      fireEvent.click(check);

      expect(check.checked).toBe(true);
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ binding: 'a:done-binding', updaterId: 'setDone', value: true }),
      );

      ui.getByRole<HTMLFormElement>('form', { name: 'Tasks' }).reset();

      expect(check.checked).toBe(false);

      fireEvent.change(first, { target: { value: 'Draft' } });

      expect(check.checked).toBe(true);

      rerender(root(frameAt(2, fields), ['b', 'a']));
      const boxes = ui.getAllByRole('textbox');

      expect([
        boxes[0] === second,
        boxes[1] === first,
        first.value,
        second.value,
        page().store.getStatus().pending,
      ]).toStrictEqual([true, true, 'Draft', 'Second', 2]);

      const firstOperation = update.mock.calls[0]?.[0] as { operationId: string };
      await act(async () => {
        done.resolve(receipt(firstOperation.operationId, 3));
        await done.promise;
      });

      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          binding: 'a:title-binding',
          updaterId: 'setTitle',
          value: 'Draft',
        }),
      );

      const secondOperation = update.mock.calls[1]?.[0] as { operationId: string };
      await act(async () => {
        title.resolve(receipt(secondOperation.operationId, 3));
        await title.promise;
      });
      rerender(
        root(
          frameAt(
            3,
            { ...fields, 'a:done': true, 'a:title': 'Saved' },
            {
              operations: [firstOperation.operationId, secondOperation.operationId],
            },
          ),
          ['b', 'a'],
        ),
      );

      expect(ui.getByDisplayValue('Saved')).toBe(first);
      expect([
        check.checked,
        page().store.getStatus().pending,
        onRecoverableError.mock.calls,
      ]).toStrictEqual([true, 0, []]);
    });

    it('drops both inputs on denial and remounts only the row in the new grant', async ({
      task,
    }) => {
      vi.stubGlobal('EventSource', FakeEventSource);
      const { form, root, view } = await fixture(task.file.filepath, name);
      const restored = deferred<Awaited<ReturnType<LiveRootProps['view']>>>();
      view.mockReturnValue(restored.promise);
      const { container, rerender } = render(root(frameAt(1, fields)));
      const ui = within(container);
      const first = ui.getByDisplayValue('First');
      const source = opened.find((stream) => !stream.closed);
      assert.isDefined(source);
      await act(async () => {
        source.emit('denied', { frame: { revision: 4 } });
        await Promise.resolve();
      });

      expect(container.childElementCount).toBe(0);

      rerender(root(frameAt(3, fields)));

      expect(container.childElementCount).toBe(0);

      await act(async () => {
        restored.resolve({
          ok: true,
          value: {
            children: form(['a']),
            frame: frameAt(5, { 'a:done': false, 'a:title': 'Restored' }),
            status: 'rendered',
          },
        });
        await restored.promise;
      });

      expect(ui.getAllByRole('checkbox')).toHaveLength(1);
      expect(ui.getAllByRole('textbox')).toHaveLength(1);
      expect(ui.getByDisplayValue('Restored')).not.toBe(first);
      expect(view).toHaveBeenCalledTimes(1);
    });
  },
);
