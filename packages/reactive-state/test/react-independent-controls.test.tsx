// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { type Elements, renderTree } from '../src/next/render.ts';
import type { ClientPart } from '../src/program.ts';
import type { ClientPartProps } from '../src/react/state.ts';

const divider = '<h2>Preferences &amp; settings</h2>';
const toggle =
  '<button type="button" aria-pressed={enabled} onClick={() => setEnabled(previous => !previous)}>Enable</button>';
const checkbox =
  '<input type="checkbox" aria-label="Enable" checked={enabled} onChange={() => setEnabled(previous => !previous)} />';

function controls(second: string, nested = false): string {
  const count = '<button type="button" onClick={increment}>Count {count}</button>';
  return [
    "import { useState } from 'react';",
    'export default function Controls() {',
    '  const [count, setCount] = useState(0);',
    '  const [enabled, setEnabled] = useState(false);',
    '  const next = count + 1;',
    '  const increment = () => setCount(next);',
    nested ? '  return <section><div className="options">' : '  return <>',
    nested ? `    <p>${count}</p>` : count,
    `    ${divider}`,
    nested ? `    <span>${second}</span>` : second,
    nested ? '  </div></section>;' : '  </>;',
    '}',
  ].join('\n');
}

async function compileControls(
  tests: string,
  source: string,
  fixedChild = false,
): Promise<{ elements: Elements; client: string | undefined; outDir: string }> {
  const root = await mkdtemp(path.join(tests, '.independent-controls-'));
  onTestFinished(async () => rm(root, { force: true, recursive: true }));
  const srcDir = path.join(root, 'src');
  const outDir = path.join(root, 'out');
  await mkdir(srcDir);
  // An application of the controls alone, which read no database, and of a `tsconfig.json` of its
  // own: of none, the compile would read the package's, whose `@/db` is the test application's.
  await writeFile(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
  );
  await writeFile(path.join(srcDir, 'controls.reactive.tsx'), source);
  if (fixedChild) {
    await writeFile(
      path.join(srcDir, 'commands.reactive.tsx'),
      'export default function Commands() { return <aside>Commands</aside>; }',
    );
  }
  const compiled = compileApp({ appDir: path.join(srcDir, 'app'), srcDir, outDir });

  expect(compiled.refusals).toStrictEqual([]);

  writeOutputs(compiled.outputs, outDir);
  const { elements } = (await import(path.join(outDir, 'elements.ts'))) as { elements: Elements };
  return {
    elements,
    client: compiled.outputs.get(path.join(outDir, 'controls.client.tsx')),
    outDir,
  };
}

function checkFlight(
  outDir: string,
  scenario: 'fixed' | 'literal' | 'prop' | 'single' | 'single-fixed',
): void {
  const probe = fileURLToPath(import.meta.resolve('./support/control-owner-flight.mjs'));
  execFileSync(process.execPath, ['--conditions=react-server', probe, scenario], {
    cwd: outDir,
    env: { ...process.env, NODE_ENV: 'production' },
    timeout: 15_000,
  });
}

function page(elements: Elements, answer?: ClientPart): ReactNode {
  const part = answer ?? { props: {}, slots: {}, states: {} };
  return renderTree({ component: 'controls', key: 'tools', kind: 'client', part }, elements);
}

/** The actual props on the generated server view's direct client references, in JSX order. */
function controlProps(elements: Elements, part: ClientPart): unknown[] {
  const placed = page(elements, part);
  if (!isValidElement<ClientPartProps>(placed) || typeof placed.type !== 'function') {
    throw new TypeError('Expected the compiled controls view.');
  }
  const renderView = placed.type as (
    input: ClientPartProps,
  ) => ReactElement<{ children: ReactNode }>;
  const view = renderView(placed.props);
  return Children.toArray(view.props.children).flatMap((child) =>
    isValidElement(child) && typeof child.type === 'function' ? [child.props] : [],
  );
}

describe('hydration of independent native controls', () => {
  afterEach(cleanup);

  it.for(['direct', 'nested'] as const)(
    'preserves %s buttons through hydration, clicks and a refreshed part',
    async (layout, { task }) => {
      const nested = layout === 'nested';
      const { elements, client } = await compileControls(
        path.dirname(task.file.filepath),
        controls(toggle, nested),
      );
      const container = document.createElement('div');
      const sent = new DOMParser().parseFromString(renderToString(page(elements)), 'text/html');
      container.append(...sent.body.childNodes);
      const ui = within(container);
      const button = ui.getByRole('button', { name: 'Count 0' });
      const enable = ui.getByRole('button', { name: 'Enable', pressed: false });
      const heading = ui.getByRole('heading', { name: 'Preferences & settings' });

      expect(client).not.toMatch(/Preferences|className="options"/u);
      expect([
        heading.previousElementSibling,
        heading.nextElementSibling,
        heading.parentElement?.className,
      ]).toStrictEqual([
        nested ? button.closest('p') : button,
        nested ? enable.closest('span') : enable,
        nested ? 'options' : '',
      ]);

      document.body.append(container);
      const onRecoverableError = vi.fn();
      const { rerender } = render(page(elements), { container, hydrate: true, onRecoverableError });
      fireEvent.click(button);

      expect(ui.getByRole('button', { name: 'Count 1' })).toBe(button);
      expect(ui.getByRole('button', { name: 'Enable', pressed: false })).toBe(enable);

      fireEvent.click(enable);
      rerender(page(elements));
      fireEvent.click(button);

      expect(ui.getByRole('button', { name: 'Count 2' })).toBe(button);
      expect(ui.getByRole('button', { name: 'Enable', pressed: true })).toBe(enable);
      expect(ui.getByRole('heading', { name: 'Preferences & settings' })).toBe(heading);
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it('passes three buttons their own scalar inputs and preserves state when those inputs change', async ({
    task,
  }) => {
    const source = [
      "import { useState } from 'react';",
      'export default function Controls({ allowed, label, step, title }: {',
      '  allowed: boolean; label: string; step: number; title: string;',
      '}) {',
      "  if (!allowed) throw new Error('Denied');",
      '  const [count, setCount] = useState(step);',
      '  const [visible, setVisible] = useState(true);',
      '  const [enabled, setEnabled] = useState(false);',
      '  const next = count + step;',
      '  const increment = () => setCount(next);',
      '  return <section><h1>Tools</h1>',
      '    <button onClick={increment}>{label} {count}</button>',
      `    ${divider}`,
      '    <button aria-pressed={visible} onClick={() => setVisible(!visible)}>Show</button>',
      '    <p>Pinning</p>',
      '    <button aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>{title}</button>',
      '  </section>;',
      '}',
    ].join('\n');
    const { elements, outDir } = await compileControls(path.dirname(task.file.filepath), source);
    const { evaluate } = (await import(path.join(outDir, 'controls.authority.mts'))) as {
      evaluate: (
        props: ClientPart['props'],
        scope: { client: (part: ClientPart) => ClientPart },
      ) => ClientPart;
    };
    const scope = { client: (part: ClientPart) => part };
    const props = { allowed: true, label: 'Add', step: 1, title: 'Enable' };
    const initial = evaluate(props, scope);
    const refreshed = evaluate({ allowed: true, label: 'Increment', step: 2, title: 'Pin' }, scope);

    expect(() => evaluate({ ...props, allowed: false }, scope)).toThrow('Denied');
    expect(controlProps(elements, initial)).toStrictEqual([
      { p0: 'Add', p1: 1 },
      {},
      { p0: 'Enable' },
    ]);
    expect(controlProps(elements, refreshed)).toStrictEqual([
      { p0: 'Increment', p1: 2 },
      {},
      { p0: 'Pin' },
    ]);

    const first = page(elements, initial);
    const container = document.createElement('div');
    const sent = new DOMParser().parseFromString(renderToString(first), 'text/html');
    container.append(...sent.body.childNodes);
    document.body.append(container);
    const ui = within(container);
    const count = ui.getByRole('button', { name: 'Add 1' });
    const show = ui.getByRole('button', { name: 'Show', pressed: true });
    const enable = ui.getByRole('button', { name: 'Enable', pressed: false });
    const onRecoverableError = vi.fn();
    const { rerender } = render(first, { container, hydrate: true, onRecoverableError });
    fireEvent.click(count);
    fireEvent.click(count);
    fireEvent.click(show);
    fireEvent.click(enable);

    rerender(page(elements, refreshed));

    expect(ui.getByRole('button', { name: 'Increment 3' })).toBe(count);
    expect(ui.getByRole('button', { name: 'Show', pressed: false })).toBe(show);
    expect(ui.getByRole('button', { name: 'Pin', pressed: true })).toBe(enable);

    fireEvent.click(count);

    expect(ui.getByRole('button', { name: 'Increment 5' })).toBe(count);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it.for(['literal', 'prop'] as const)(
    'retains the nested display preferences with a %s initial size',
    async (seed, { task }) => {
      const tests = path.dirname(task.file.filepath);
      const source = await readFile(
        path.resolve(
          tests,
          '../../../fixtures/next-project-todo/variants/probe-nested-controls/src/components/display-preferences.reactive.tsx',
        ),
        'utf8',
      );
      const seeded = source
        .replace(
          'DisplayPreferences()',
          'DisplayPreferences({ initialSize }: { initialSize: number })',
        )
        .replace('useState(100)', 'useState(initialSize)');
      const { elements, client, outDir } = await compileControls(
        tests,
        seed === 'prop' ? seeded : source,
      );
      const props = (initialSize: number): ClientPart => {
        const forwarded = seed === 'prop' ? { initialSize } : {};
        return { props: forwarded, slots: {}, states: {} };
      };
      checkFlight(outDir, seed);
      const initial = page(elements, props(100));
      const container = document.createElement('div');
      const sent = new DOMParser().parseFromString(renderToString(initial), 'text/html');
      container.append(...sent.body.childNodes);
      const ui = within(container);
      const size = ui.getByRole('button', { name: 'Text size 100%' });
      const contrast = ui.getByRole('button', { name: 'High contrast', pressed: false });
      const pin = ui.getByRole('button', { name: 'Pin preferences', pressed: false });
      const innerHeading = ui.getByRole('heading', { name: 'Contrast' });
      const outerHeading = ui.getByRole('heading', { name: 'Quick access' });

      expect(client).not.toMatch(/Quick access|<section>|<aside>/u);
      expect([
        innerHeading.previousElementSibling,
        innerHeading.nextElementSibling,
        outerHeading.previousElementSibling,
        outerHeading.nextElementSibling,
      ]).toStrictEqual([
        size.parentElement,
        contrast.parentElement,
        innerHeading.parentElement,
        pin.parentElement,
      ]);

      document.body.append(container);
      const onRecoverableError = vi.fn();
      const { rerender } = render(initial, { container, hydrate: true, onRecoverableError });
      fireEvent.click(size);
      fireEvent.click(pin);

      expect(ui.getByRole('button', { name: 'High contrast', pressed: false })).toBe(contrast);

      fireEvent.click(contrast);
      rerender(page(elements, props(150)));

      expect(ui.getByRole('button', { name: 'Text size 125%' })).toBe(size);
      expect(ui.getByRole('button', { name: 'Pin preferences', pressed: true })).toBe(pin);
      expect(ui.getByRole('button', { name: 'High contrast', pressed: true })).toBe(contrast);
      expect(ui.getByRole('heading', { name: 'Quick access' })).toBe(outerHeading);
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it.for(['useState', 'useReactiveState'] as const)(
    'streams a wrapped fixed slot beside an input-free %s button and preserves the button on refresh',
    async (hook, { task }) => {
      const source = [
        hook === 'useState'
          ? "import { useState } from 'react';"
          : "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import Commands from '@/commands.reactive';",
        'export default function Controls() {',
        `  const [count, setCount] = ${hook}(0);`,
        '  return <section><button onClick={() => setCount(count + 1)}>Count {count}</button>',
        '    <footer><Commands /></footer></section>;',
        '}',
      ].join('\n');
      const { elements, outDir } = await compileControls(
        path.dirname(task.file.filepath),
        source,
        true,
      );
      checkFlight(outDir, 'fixed');
      const detail = (label: string) =>
        page(elements, { props: {}, slots: { s0: label }, states: {} });
      const first = detail('Commands');
      const html = renderToString(first);

      expect(html).toBe(
        '<section><button>Count <!-- -->0</button><footer>Commands</footer></section>',
      );

      const container = document.createElement('div');
      container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
      const ui = within(container);
      const button = ui.getByRole('button', { name: 'Count 0' });
      const onRecoverableError = vi.fn();
      const { rerender } = render(first, { container, hydrate: true, onRecoverableError });
      fireEvent.click(button);
      rerender(detail('Updated commands'));

      expect(ui.getByRole('button', { name: 'Count 1' })).toBe(button);
      expect(ui.getByText('Updated commands').tagName).toBe('FOOTER');
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it.for(['single', 'single-fixed'] as const)(
    'hydrates a %s scalar button and preserves its state across refresh',
    async (scenario, { task }) => {
      const withSlot = scenario === 'single-fixed';
      const counter = '<h1>{title}</h1><button onClick={add}>Count {count}</button>';
      const footer = withSlot ? '<footer><Commands /></footer>' : '';
      const source = [
        "import { useState } from 'react';",
        ...(withSlot ? ["import Commands from '@/commands.reactive';"] : []),
        'export default function Controls({ initialSize: size, title }: { initialSize: number; title: string }) {',
        '  const seed = size;',
        '  const [count, setCount] = useState(seed);',
        '  const add = () => setCount(current => current + size);',
        `  return <section>${counter}${footer}</section>;`,
        '}',
      ].join('\n');
      const { elements, outDir } = await compileControls(
        path.dirname(task.file.filepath),
        source,
        withSlot,
      );
      checkFlight(outDir, scenario);
      const detail = (title: string, initialSize: number) => {
        return page(elements, {
          props: { title, initialSize },
          slots: withSlot ? { s0: `${title} commands` } : {},
          states: {},
        });
      };
      const initial = detail('Size', 2);
      const container = document.createElement('div');
      const html = renderToString(initial);
      container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
      const ui = within(container);
      const button = ui.getByRole('button', { name: 'Count 2' });
      const onRecoverableError = vi.fn();
      const { rerender } = render(initial, { container, hydrate: true, onRecoverableError });
      fireEvent.click(button);
      rerender(detail('Updated size', 5));

      expect(ui.getByRole('button', { name: 'Count 4' })).toBe(button);
      expect(ui.getByRole('heading', { name: 'Updated size' })).toBeDefined();
      expect(ui.queryByText('Updated size commands')?.tagName).toBe(
        withSlot ? 'FOOTER' : undefined,
      );

      fireEvent.click(button);

      expect(ui.getByRole('button', { name: 'Count 9' })).toBe(button);
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it('restores a reset controlled checkbox when a sibling triggers a render', async ({ task }) => {
    const { elements, client } = await compileControls(
      path.dirname(task.file.filepath),
      controls(checkbox),
    );
    const { container } = render(
      <form>
        {page(elements)}
        <button type="reset">Reset</button>
      </form>,
    );
    const ui = within(container);
    const input = ui.getByRole<HTMLInputElement>('checkbox', { checked: false });
    fireEvent.click(input);

    expect(input.checked).toBe(true);

    fireEvent.click(ui.getByRole('button', { name: 'Reset' }));

    expect(input.checked).toBe(false);

    fireEvent.click(ui.getByRole('button', { name: 'Count 0' }));

    expect(ui.getByRole('button', { name: 'Count 1' })).toBeDefined();
    expect(input.checked).toBe(true);
    expect(client).toContain(divider);
  });
});
