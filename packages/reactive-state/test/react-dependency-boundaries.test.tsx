// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { type ReactNode, useId, useState } from 'react';
import { renderToString } from 'react-dom/server';
import {
  afterAll,
  afterEach,
  assert,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { type Elements, renderTree } from '../src/next/render.ts';

vi.mock(import('react'), async (original) => {
  const react = await original();
  return { ...react, useState: vi.fn(react.useState) };
});

const reactState = "import { useState } from 'react';";
const commands = "import Commands from '@/commands.reactive';";
const buttons = [
  '<button onClick={() => setN(n + 1)}>{n}</button>',
  "<button onClick={() => setPinned(!pinned)}>{pinned ? 'Unpin' : 'Pin'}</button>",
].join('');
const controls = `<div role="group">${buttons}</div>`;
const slot = '<><Commands /></>';
function panel(rendered: string, extraHooks: readonly string[] = []): string[] {
  return [
    reactState,
    commands,
    'export default function Panel() {',
    '  const [n, setN] = useState(0);',
    '  const [pinned, setPinned] = useState(false);',
    ...extraHooks,
    `  return ${rendered};`,
    '}',
  ];
}

// A second server-only field makes the previous view copy its remaining props per owner.
// Without it, equal rendered owners can share the original props map in Flight.
function editor(hasHeading: boolean): string[] {
  const extra = hasHeading ? ', heading' : '';
  const field = hasHeading ? '; heading: string' : '';
  const heading = hasHeading ? '<p>{heading}</p>' : '';
  return [
    reactState,
    commands,
    `export default function Editor({ title: caption, suffix${extra} }: { title: string; suffix: string${field} }) {`,
    "  const [draft, setDraft] = useState<typeof caption>('');",
    '  return <section><h2>{caption}</h2>',
    heading,
    '  <div><output>{draft}</output>',
    '    <button onClick={() => setDraft(current => current + suffix)}>Append</button>',
    '  </div><Commands /></section>;',
    '}',
  ];
}

function action(spacers: number): string[] {
  return [
    reactState,
    'export default function Action() {',
    '  const [open, setOpen] = useState(false);',
    "  const [caption, setCaption] = useState('Preferences');",
    '  const [pinned, setPinned] = useState(true);',
    '  return <section data-testid="owner"><div>',
    "    <button onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'}</button>",
    "    <span>{open ? 'Yes' : 'No'}</span>",
    '  </div><p>Divider</p>',
    '<span />'.repeat(spacers),
    '  <aside><small>{caption}</small>',
    "    <button onClick={() => setPinned(!pinned)}>{pinned ? 'Unpin' : 'Pin'}</button>",
    '  </aside></section>;',
    '}',
  ];
}

function siblingPanel(before: boolean, count: number): string[] {
  const hooks: string[] = [];
  let peers = buttons;
  for (let index = 3; index <= count; index++) {
    const name = `count${String(index)}`;
    const setter = `setCount${String(index)}`;
    hooks.push(`  const [${name}, ${setter}] = useState(0);`);
    peers += `<button onClick={() => ${setter}(${name} + 1)}>Count ${String(index)}: {${name}}</button>`;
  }
  return panel(before ? `<div>${slot}${peers}</div>` : `<article>${peers}${slot}</article>`, hooks);
}

const slotPanels = {
  leading: siblingPanel(true, 2),
  trailing: siblingPanel(false, 2),
  'leading-three': siblingPanel(true, 3),
  'trailing-three': siblingPanel(false, 3),
  'trailing-four': siblingPanel(false, 4),
  'trailing-five': siblingPanel(false, 5),
};
function sharedCounter(attribute: string): string[] {
  const button = '<button onClick={() => setN(n + 1)}>{n}</button>';
  return [
    reactState,
    'export default function Shared() {',
    '  const [n, setN] = useState(0);',
    `  return <section ${attribute}>${button}<p>Static</p>${button}</section>;`,
    '}',
  ];
}

const middle = [
  reactState,
  commands,
  'export default function Tools({ access }: { access: string }) {',
  "  if (!access) throw new Error('Denied');",
  '  const [n, setN] = useState(0);',
  '  const [open, setOpen] = useState(false);',
  '  const inc = () => setN(n + 1);',
  '  const toggle = () => setOpen(!open);',
  "  return <section><div><span>{n}</span><button onClick={inc}>Add</button></div><Commands /><aside><button onClick={toggle}>{open ? 'Close' : 'Open'}</button></aside></section>;",
  '}',
];
// A suppression on the return leaves the original JSX positions and owner intact.
const unsplit: Record<string, string[]> = Object.fromEntries(
  Object.entries({ ...slotPanels, middle }).map(([name, lines]) => {
    return [
      `original-${name}`,
      lines.map((line) => (line.startsWith('  return ') ? `  // @ts-ignore\n${line}` : line)),
    ];
  }),
);

const seedCases = [
  { type: 'number', initial: 10, refreshed: 20, edited: 21, update: 'saved + 1', display: 'saved' },
  { type: 'string', initial: '', refreshed: 'server', edited: '', update: "''", display: 'saved' },
  {
    type: 'boolean',
    initial: false,
    refreshed: true,
    edited: false,
    update: '!saved',
    display: "saved ? 'true' : 'false'",
  },
] as const;

function seeded({ type, update, display }: (typeof seedCases)[number]): string[] {
  const button = '<button aria-label={"Increment " + count} onClick={() => setCount(count + 1)}>';
  const caption = 'Count {count}';
  const counter =
    type === 'number'
      ? `${button}${caption}</button>`
      : `<span>${caption}</span>${button}Increment</button>`;
  return [
    reactState,
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    `export default function Seeded({ seed }: { seed: ${type} }) {`,
    '  const [saved, setSaved] = useReactiveState(seed);',
    '  const [count, setCount] = useState(0);',
    `  return <section><button aria-label="Saved" onClick={() => setSaved(${update})}>{${display}}</button>`,
    `    ${counter}</section>;`,
    '}',
  ];
}

const files = {
  ...Object.fromEntries(seedCases.map((entry) => [`seeded-${entry.type}`, seeded(entry)])),
  ...slotPanels,
  ...unsplit,
  middle,
  'shared-label': [
    reactState,
    'export default function Panel({ label }: { label: string }) {',
    '  const [n, setN] = useState(0);',
    '  return <div><button onClick={() => setN(n + 1)}>{n}</button><p>Static</p><button onClick={() => setN(n + 1)}>{label}</button></div>;',
    '}',
  ],
  interior: sharedCounter('className="card"'),
  'parent-read': sharedCounter('data-count={n}'),
  action: action(0),
  wide: action(28),
  adjacent: panel(`<div>${slot}${controls}</div>`),
  following: panel(`<article>${controls}${slot}</article>`),
  fragment: panel(`<>${slot}${controls}</>`),
  repeated: [
    reactState,
    "import { useCount } from '@/use-count';",
    'export default function Repeated({ first, second }: { first: number; second: number }) {',
    '  const [a, sa] = useCount(first);',
    '  const [b, sb] = useCount(second);',
    '  const [count, setCount] = useState(0);',
    '  return <section><button onClick={() => sa(a + 1)}>{a}</button>',
    '    <button onClick={() => sb(b + 1)}>{b}</button>',
    '    <button onClick={() => setCount(count + 1)}>{count}</button></section>;',
    '}',
  ],
  observed: [
    reactState,
    "import { useObserved } from '@/use-observed';",
    'export default function Observed() {',
    '  const [value, setValue] = useObserved(0);',
    '  const [count, setCount] = useState(0);',
    '  return <section><span onClick={() => setValue(value + 1)}>{value}</span>',
    '    <button onClick={() => setCount(count + 1)}>{count}</button></section>;',
    '}',
  ],
  card: [
    reactState,
    commands,
    'export default function Card({ caption }: { caption: string }) {',
    '  const [n, setN] = useState(0);',
    '  return <section><h2>{caption}</h2><div><output>{n}</output>',
    '    <button onClick={() => setN(n + 1)}>Add</button></div><Commands /></section>;',
    '}',
  ],
  panel: editor(true),
  reused: editor(false),
  commands: ['export default function Commands() { return <aside>Commands</aside>; }'],
};

function CommandInput({ name }: { readonly name: string }) {
  const id = useId();
  return (
    <label htmlFor={id}>
      {name}
      <input id={id} />
    </label>
  );
}

function CommandFields() {
  return (
    <aside>
      <CommandInput name="Title" />
      <CommandInput name="Notes" />
    </aside>
  );
}

describe('dependency-selected client and server boundaries', () => {
  let root: string;
  let outDir: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(import.meta.dirname, '.dependency-boundaries-'));
    const srcDir = path.join(root, 'src');
    outDir = path.join(root, 'out');
    await mkdir(srcDir);
    await writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    );
    for (const [name, lines] of Object.entries(files))
      await writeFile(path.join(srcDir, `${name}.reactive.tsx`), lines.join('\n'));
    await writeFile(
      path.join(srcDir, 'use-count.ts'),
      [
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        'export function useCount(seed: number) {',
        '  const [value, setValue] = useReactiveState(seed);',
        '  return [value, setValue] as const;',
        '}',
      ].join('\n'),
    );
    await writeFile(
      path.join(srcDir, 'use-observed.ts'),
      [
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import { useLayoutEffect } from 'react';",
        'export function useObserved(seed: number) {',
        '  const [value, setValue] = useReactiveState(0);',
        '  const effect = useLayoutEffect(() => { document.title += "!"; });',
        '  return [value, setValue] as const;',
        '}',
      ].join('\n'),
    );
    const compiled = compileApp({ appDir: path.join(srcDir, 'app'), outDir, srcDir });
    if (compiled.refusals.length > 0) throw new Error(JSON.stringify(compiled.refusals));
    writeOutputs(compiled.outputs, outDir);
  });

  afterEach(cleanup);

  afterAll(async () => rm(root, { force: true, recursive: true }));

  it('delivers one client and the shell before a held slot, using fewer Flight bytes', () => {
    const probe = fileURLToPath(import.meta.resolve('./support/dependency-flight.mjs'));
    const output = execFileSync(process.execPath, ['--conditions=react-server', probe], {
      cwd: outDir,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production' },
      timeout: 15_000,
    });
    const results = JSON.parse(output) as {
      component: string;
      original: number;
      selected: number;
    }[];

    expect(new Set(results.map(({ component }) => component))).toStrictEqual(
      new Set([
        'adjacent',
        'card',
        'following',
        'fragment',
        'panel',
        'reused',
        'shared-label',
        ...Object.keys(slotPanels),
      ]),
    );

    const unchanged = new Set(['fragment', 'reused', 'shared-label', 'trailing-five']);
    const preserved = results.filter(({ component }) => unchanged.has(component));

    expect(preserved.map(({ selected }) => selected)).toStrictEqual(
      preserved.map(({ original }) => original),
    );

    const hosts = results.filter(({ component }) => !unchanged.has(component));
    for (const { original, selected } of hosts) expect(selected).toBeLessThan(original);
  });

  it.for([
    { component: 'interior', expectedCount: undefined },
    { component: 'parent-read', expectedCount: '2' },
  ])(
    'updates both buttons and their parent attributes for $component',
    async ({ component, expectedCount }) => {
      const { elements } = (await import(path.join(outDir, 'elements.ts'))) as {
        elements: Elements;
      };
      const page = renderTree(
        {
          component,
          key: 'counter',
          kind: 'client',
          part: { props: {}, slots: {}, states: {} },
        },
        elements,
      );
      const container = document.createElement('div');
      const html = new DOMParser().parseFromString(renderToString(page), 'text/html');
      container.append(...html.body.childNodes);
      const ui = within(container);
      const caption = ui.getByText('Static');
      const [left, right] = ui.getAllByRole('button', { name: '0' });
      assert.isDefined(left);
      assert.isDefined(right);
      const onRecoverableError = vi.fn();
      render(page, { container, hydrate: true, onRecoverableError });
      fireEvent.click(left);
      fireEvent.click(right);

      expect(ui.getAllByRole('button', { name: '2' })).toStrictEqual([left, right]);
      expect(ui.getByText('Static')).toBe(caption);
      expect(caption.parentElement?.dataset['count']).toBe(expectedCount);
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it('delivers both independent client references before a middle slot resolves', () => {
    const probe = fileURLToPath(import.meta.resolve('./support/dependency-flight.mjs'));
    const output = execFileSync(process.execPath, ['--conditions=react-server', probe, 'middle'], {
      cwd: outDir,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production' },
      timeout: 15_000,
    });
    const results = JSON.parse(output) as {
      accessLength: number;
      beforePlacement: { prefix: number; total: number };
      original: { prefix: number; total: number };
      selected: { prefix: number; total: number };
    }[];

    expect(results).toHaveLength(8);

    for (const { beforePlacement, selected } of results) {
      expect(selected.prefix).toBeGreaterThan(0);
      expect(selected.total).toBeGreaterThan(selected.prefix);
      expect(selected.prefix).toBeLessThan(beforePlacement.prefix);
      expect(selected.total).toBeLessThan(beforePlacement.total);
    }
    const longInputs = results.filter(({ accessLength }) => accessLength === 512);

    expect(longInputs).toHaveLength(4);

    for (const { original, selected } of longInputs) {
      expect(selected.prefix).toBeLessThan(original.prefix);
      expect(selected.total).toBeLessThan(original.total);
    }
  });

  it('retains keyed counter and toggle owners and the middle slot’s useId across refresh', async () => {
    const { elements } = (await import(path.join(outDir, 'elements.ts'))) as { elements: Elements };
    const registry = {
      ...elements,
      modules: { ...elements.modules, 'fixture#Fields': CommandFields },
    };
    const page = (component: string, keys: readonly string[]) => {
      return renderTree(
        keys.map((key) => {
          return {
            key,
            component,
            kind: 'client',
            part: {
              props: { access: 'enabled' },
              slots: {
                s0: {
                  children: [],
                  key: 'fields',
                  kind: 'module',
                  module: 'fixture',
                  name: 'Fields',
                  props: {},
                },
              },
              states: {},
            },
          };
        }),
        registry,
      );
    };
    const keys = ['one', 'two'];
    const html = renderToString(page('original-middle', keys));
    const selected = page('middle', keys);

    expect(renderToString(selected)).toBe(html);

    const container = document.createElement('div');
    container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
    const [firstPanel, secondPanel] = container.querySelectorAll('section');

    assert.isDefined(firstPanel);
    assert.isDefined(secondPanel);

    const first = within(firstPanel);
    const second = within(secondPanel);
    const label = first.getByLabelText('Title');
    const otherLabel = second.getByLabelText('Title');
    const add = first.getByRole('button', { name: 'Add' });
    const toggle = second.getByRole('button', { name: 'Open' });
    const onRecoverableError = vi.fn();
    const { rerender } = render(selected, { container, hydrate: true, onRecoverableError });
    const hooks = vi.mocked(useState);
    hooks.mockClear();
    fireEvent.click(add);

    expect(hooks.mock.calls).toStrictEqual([[0]]);

    hooks.mockClear();
    fireEvent.click(toggle);

    expect(hooks.mock.calls).toStrictEqual([[false]]);

    rerender(page('middle', keys.toReversed()));

    expect({
      keyedOrder: container.firstElementChild === secondPanel,
      sameCounter: first.getByRole('button', { name: 'Add' }) === add,
      sameToggle: second.getByRole('button', { name: 'Close' }) === toggle,
      sameInputs:
        first.getByLabelText('Title') === label && second.getByLabelText('Title') === otherLabel,
      distinctIds: label.id !== otherLabel.id,
    }).toStrictEqual({
      keyedOrder: true,
      sameCounter: true,
      sameToggle: true,
      sameInputs: true,
      distinctIds: true,
    });
    expect([first.getByText('1').textContent, second.getByText('0').textContent]).toStrictEqual([
      '1',
      '0',
    ]);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('preserves the hydrated draft while the view and its captured client input refresh', async () => {
    const { elements } = (await import(path.join(outDir, 'elements.ts'))) as { elements: Elements };
    const page = (title: string, suffix: string, command: string): ReactNode => {
      return renderTree(
        {
          component: 'panel',
          key: 'edit',
          kind: 'client',
          part: {
            props: { heading: 'Draft editor', suffix, title },
            slots: { s0: command },
            states: {},
          },
        },
        elements,
      );
    };
    const first = page('Edit & append', 'A', 'Original command');
    const container = document.createElement('div');
    const html = new DOMParser().parseFromString(renderToString(first), 'text/html');
    container.append(...html.body.childNodes);
    const ui = within(container);
    const caption = ui.getByRole('heading', { name: 'Edit & append' });
    const append = ui.getByRole('button', { name: 'Append' });
    const output = ui.getByRole('status');
    const onRecoverableError = vi.fn();
    const { rerender } = render(first, { container, hydrate: true, onRecoverableError });
    fireEvent.click(append);

    expect(output.textContent).toBe('A');

    rerender(page('Updated caption', 'B', 'Updated command'));
    fireEvent.click(append);

    expect(ui.getByRole('heading', { name: 'Updated caption' })).toBe(caption);
    expect(ui.getByRole('button', { name: 'Append' })).toBe(append);
    expect(ui.getByRole('status')).toBe(output);
    expect(output.textContent).toBe('AB');
    expect(ui.getByText('Updated command')).toBeDefined();
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it.for(Object.keys(slotPanels))(
    'preserves nested useId paths for %s controls',
    async (component) => {
      const { elements } = (await import(path.join(outDir, 'elements.ts'))) as {
        elements: Elements;
      };
      const registry = {
        ...elements,
        modules: { ...elements.modules, 'fixture#Fields': CommandFields },
      };
      const fields = {
        children: [],
        key: 'fields',
        kind: 'module',
        module: 'fixture',
        name: 'Fields',
        props: {},
      } as const;
      const model = {
        key: 'panel',
        kind: 'client',
        part: { props: {}, slots: { s0: fields }, states: {} },
      } as const;
      const html = renderToString(
        renderTree({ ...model, component: `original-${component}` }, registry),
      );
      const selected = renderTree({ ...model, component }, registry);

      expect(renderToString(selected)).toBe(html);

      const container = document.createElement('div');
      container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
      const ui = within(container);
      const inputs = ui.getAllByRole('textbox');
      const onRecoverableError = vi.fn();
      render(selected, { container, hydrate: true, onRecoverableError });
      fireEvent.click(ui.getByRole('button', { name: '0' }));

      expect(ui.getByLabelText('Title')).toBe(inputs[0]);
      expect(ui.getByLabelText('Notes')).toBe(inputs[1]);
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it.for(['action', 'wide'] as const)(
    'hydrates %s and skips the adjacent display-only state when either button updates',
    async (component) => {
      const { elements } = (await import(path.join(outDir, 'elements.ts'))) as {
        elements: Elements;
      };
      const page = (): ReactNode => {
        return renderTree(
          {
            component,
            key: 'tools',
            kind: 'client',
            part: { props: {}, slots: {}, states: {} },
          },
          elements,
        );
      };
      const container = document.createElement('div');
      const html = new DOMParser().parseFromString(renderToString(page()), 'text/html');
      container.append(...html.body.childNodes);
      document.body.append(container);
      const ui = within(container);
      const open = ui.getByRole('button', { name: 'Open' });
      const pin = ui.getByRole('button', { name: 'Unpin' });
      const caption = ui.getByText('Preferences');
      const owner = ui.getByTestId('owner');
      const spacers = [...owner.querySelectorAll(':scope > span')];

      expect(spacers).toHaveLength(component === 'wide' ? 28 : 0);

      const onRecoverableError = vi.fn();
      const { rerender } = render(page(), { container, hydrate: true, onRecoverableError });
      const stateRender = vi.mocked(useState);
      stateRender.mockClear();
      fireEvent.click(open);

      expect(ui.getByRole('button', { name: 'Close' })).toBe(open);
      expect(ui.getByText('Yes')).toBeDefined();
      expect(stateRender.mock.calls).toStrictEqual([[false]]);

      stateRender.mockClear();
      fireEvent.click(pin);

      expect({
        calls: stateRender.mock.calls,
        captionBesidePin: pin.previousElementSibling === caption,
        sameButton: ui.getByRole('button', { name: 'Pin' }) === pin,
      }).toStrictEqual({ calls: [[true]], captionBesidePin: true, sameButton: true });

      stateRender.mockClear();
      rerender(page());
      const refreshed = ui.getByTestId('owner').querySelectorAll(':scope > span');

      expect(stateRender).toHaveBeenCalledWith('Preferences');
      expect({
        sameOpen: ui.getByRole('button', { name: 'Close' }) === open,
        samePin: ui.getByRole('button', { name: 'Pin' }) === pin,
        spacerCount: refreshed.length,
        sameSpacers: spacers.every((node, index) => node === refreshed[index]),
      }).toStrictEqual({
        sameOpen: true,
        samePin: true,
        spacerCount: spacers.length,
        sameSpacers: true,
      });
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it.each(seedCases)(
    'hydrates the $type authority seed and skips its owner when the local counter updates',
    async ({ type, initial, refreshed, edited }) => {
      const { elements } = (await import(path.join(outDir, 'elements.ts'))) as {
        elements: Elements;
      };
      const page = (seed: string | boolean | number): ReactNode => {
        return renderTree(
          {
            component: `seeded-${type}`,
            key: 'panel',
            kind: 'client',
            part: { props: {}, slots: {}, states: { saved: { value: seed } } },
          },
          elements,
        );
      };
      const first = page(initial);
      const container = document.createElement('div');
      const sent = new DOMParser().parseFromString(renderToString(first), 'text/html');
      container.append(...sent.body.childNodes);
      const ui = within(container);
      const savedButton = () => ui.getByRole('button', { name: 'Saved' });
      const saved = savedButton();
      const display = ui.getByText('Count 0');
      const counter = ui.getByRole('button', { name: 'Increment 0' });

      expect(saved.textContent).toBe(String(initial));

      const onRecoverableError = vi.fn();
      const { rerender } = render(first, { container, hydrate: true, onRecoverableError });
      const stateRender = vi.mocked(useState);
      stateRender.mockClear();
      fireEvent.click(counter);

      expect(stateRender.mock.calls).toStrictEqual([[0]]);
      expect(ui.getByText('Count 1')).toBe(display);

      rerender(page(refreshed));

      expect(savedButton().textContent).toBe(String(refreshed));

      fireEvent.click(saved);

      for (const seed of [initial, refreshed]) {
        rerender(page(seed));

        expect(savedButton().textContent).toBe(String(edited));
      }

      expect(savedButton()).toBe(saved);
      expect(ui.getByRole('button', { name: 'Increment 1' })).toBe(counter);
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it('isolates the hydrated repeated hook owner', async () => {
    const { elements } = (await import(path.join(outDir, 'elements.ts'))) as {
      elements: Elements;
    };
    const page = (seed: number): ReactNode => {
      return renderTree(
        {
          component: 'repeated',
          key: 'panel',
          kind: 'client',
          part: {
            props: {},
            slots: {},
            states: {
              'useCount#0.value': { value: seed },
              'useCount#1.value': { value: seed + 100 },
            },
          },
        },
        elements,
      );
    };
    const first = page(10);
    const container = document.createElement('div');
    const sent = new DOMParser().parseFromString(renderToString(first), 'text/html');
    container.append(...sent.body.childNodes);
    const ui = within(container);
    const saved = ui.getByRole('button', { name: '10' });
    const other = ui.getByRole('button', { name: '110' });
    const counter = ui.getByRole('button', { name: '0' });
    const onRecoverableError = vi.fn();
    const { rerender } = render(first, { container, hydrate: true, onRecoverableError });
    const stateRender = vi.mocked(useState);
    stateRender.mockClear();
    fireEvent.click(counter);

    expect(stateRender.mock.calls).toStrictEqual([[0]]);
    expect(ui.getByRole('button', { name: '1' })).toBe(counter);

    rerender(page(20));

    expect(ui.getByRole('button', { name: '20' })).toBe(saved);
    expect(ui.getByRole('button', { name: '120' })).toBe(other);

    fireEvent.click(saved);
    rerender(page(30));

    expect(ui.getByRole('button', { name: '21' })).toBe(saved);
    expect(ui.getByRole('button', { name: '130' })).toBe(other);
    expect(ui.getByRole('button', { name: '1' })).toBe(counter);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('runs a compiled custom hook’s layout effect when its sibling updates', async () => {
    const { elements } = (await import(path.join(outDir, 'elements.ts'))) as { elements: Elements };
    const original = document.title;
    onTestFinished(() => {
      document.title = original;
    });
    const ui = render(
      renderTree(
        {
          component: 'observed',
          key: 'panel',
          kind: 'client',
          part: { props: {}, slots: {}, states: {} },
        },
        elements,
      ),
    );

    expect(document.title).toBe(`${original}!`);

    const counter = ui.getByRole('button', { name: '0' });
    fireEvent.click(counter);

    expect(ui.getByRole('button', { name: '1' })).toBe(counter);
    expect(document.title).toBe(`${original}!!`);
  });

  it.for(['adjacent', 'following', 'leading', 'trailing'] as const)(
    'updates controls independently and preserves them when the %s slot is replaced',
    async (component) => {
      const { elements } = (await import(path.join(outDir, 'elements.ts'))) as {
        elements: Elements;
      };
      const page = (label: string): ReactNode => {
        return renderTree(
          {
            component,
            key: 'panel',
            kind: 'client',
            part: {
              props: {},
              slots: {
                s0: { children: [label], key: label, kind: 'element', props: {}, type: 'aside' },
              },
              states: {},
            },
          },
          elements,
        );
      };
      const first = page('Original commands');
      const container = document.createElement('div');
      const html = new DOMParser().parseFromString(renderToString(first), 'text/html');
      container.append(...html.body.childNodes);
      const ui = within(container);
      const counter = ui.getByRole('button', { name: '0' });
      const pin = ui.getByRole('button', { name: 'Pin' });
      const before = component === 'adjacent' || component === 'leading';
      const edge = ui.queryByRole('group') ?? (before ? counter : pin);
      const neighbor = before ? 'previousElementSibling' : 'nextElementSibling';
      const original = ui.getByText('Original commands');

      expect([edge[neighbor] === original, counter.nextElementSibling === pin]).toStrictEqual([
        true,
        true,
      ]);

      const onRecoverableError = vi.fn();
      const { rerender } = render(first, { container, hydrate: true, onRecoverableError });
      const stateRender = vi.mocked(useState);
      stateRender.mockClear();
      fireEvent.click(counter);

      expect(stateRender.mock.calls).toStrictEqual([[0]]);

      stateRender.mockClear();
      fireEvent.click(pin);

      expect(stateRender.mock.calls).toStrictEqual([[false]]);

      rerender(page('Updated commands'));

      expect({
        sameCounter: ui.getByRole('button', { name: '1' }) === counter,
        samePin: ui.getByRole('button', { name: 'Unpin' }) === pin,
        adjacentButtons: counter.nextElementSibling === pin,
        slotAtEdge: edge[neighbor] === ui.getByText('Updated commands'),
      }).toStrictEqual({
        sameCounter: true,
        samePin: true,
        adjacentButtons: true,
        slotAtEdge: true,
      });
      expect(container.contains(original)).toBe(false);
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it('uses a same-stem replacement for either graph-selected view after compilation', () => {
    const file = fileURLToPath(import.meta.resolve('./support/public-override-flight.mjs'));

    expect(() => {
      execFileSync(process.execPath, ['--conditions=react-server', file], {
        cwd: outDir,
        env: { ...process.env, NODE_ENV: 'production' },
        timeout: 15_000,
      });
    }).not.toThrow();
  });
});
