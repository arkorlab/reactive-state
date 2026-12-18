// @vitest-environment jsdom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { type ReactElement, StrictMode, useId } from 'react';
import { renderToString } from 'react-dom/server';
import { isFunctionDeclaration } from 'typescript/ast';
import type { API } from 'typescript/sync';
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

import { effectful } from '../src/compiler/boundary-legality-order.ts';
import { callsHook } from '../src/compiler/boundary-legality-reading.ts';
import { choosePlansWith } from '../src/compiler/boundary-printing.ts';
import { compileApp, openTypeScript, writeOutputs } from '../src/compiler/index.ts';
import { checkNativeHooks } from '../src/compiler/native-state.ts';
import { type Elements, renderTree } from '../src/next/render.ts';
import type { ClientPart } from '../src/program.ts';

const IMPORTS = [
  "import React, { useEffect, useEffect as sync, useRef, useState } from 'react';",
  "import * as Hooks from 'react';",
];

function UnsplitPanel() {
  const id = useId();
  return (
    <div>
      <button id={id}>Open</button>
      <button>Count {0}</button>
    </div>
  );
}

function counterPanel(action: string) {
  return [
    '<section className="long-enough-to-keep-the-whole-panel-out-of-flight">',
    `<button onClick={() => setOpen(!open)}>${action}</button>`,
    '<button onClick={() => setCount(count + 1)}>{count}</button>',
    '</section>',
  ].join('');
}

function hydrated(first: ReactElement, html = renderToString(first)) {
  const sent = new DOMParser().parseFromString(html, 'text/html');
  const container = document.createElement('div');
  container.append(...sent.body.childNodes);
  const onRecoverableError = vi.fn();
  const view = render(first, { container, hydrate: true, onRecoverableError });
  return { container, onRecoverableError, view };
}

describe('the client hook walk', () => {
  it('does not rescan the component body for each handler or local component', () => {
    using api = openTypeScript();
    function walks(count: number) {
      const ids = Array.from({ length: count }, (_, index) => `inc${String(index)}`);
      using file = api.createSourceFile(
        'handlers.tsx',
        [
          "import { useState } from 'react';",
          'function Counter() {',
          'const [n, setN] = useState(0);',
          ...ids.map((id) => `const ${id} = () => setN(x => x + 1);`),
          ...ids.map(
            (id) => `const Button${id} = () => <button onClick={${id}}>Increment</button>;`,
          ),
          'return <section>{n}',
          ...ids.map((id) => `<Button${id} />`),
          '</section>;',
          '}',
        ].join('\n'),
      );
      const body = file.sourceFile.statements.find(isFunctionDeclaration)?.body;
      if (body === undefined) throw new Error('Missing counter body');
      const spy = vi.spyOn(body, 'forEachChild');
      try {
        checkNativeHooks(body, (message) => {
          throw new Error(message);
        });
        return spy.mock.calls.length;
      } finally {
        spy.mockRestore();
      }
    }
    const many = 64;

    expect(walks(many)).toBe(walks(2));
  });
});

describe.each([true, false])('compiled React effects with authority = %s', (authority) => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterEach(() => {
    cleanup();
    document.title = '';
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  async function compile(...body: string[]) {
    const dir = await mkdtemp(path.join(import.meta.dirname, '.effects-'));
    onTestFinished(async () => rm(dir, { recursive: true, force: true }));
    const srcDir = path.join(dir, 'src');
    const appDir = path.join(dir, 'app');
    const outDir = path.join(dir, 'out');
    const route = path.join(appDir, '[label]');
    await mkdir(srcDir);
    await mkdir(route, { recursive: true });
    await writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { jsx: 'react-jsx', paths: { '@/*': ['./src/*'] } },
      }),
    );
    await writeFile(
      path.join(route, 'page.tsx'),
      [
        "import Demo from '@/demo.reactive';",
        'export default async function Page({ params }) {',
        '  const { label } = await params;',
        '  return <Demo label={label} />;',
        '}',
      ].join('\n'),
    );
    await writeFile(
      path.join(srcDir, 'demo.reactive.tsx'),
      [
        ...IMPORTS,
        ...(body.some((line) => line.includes('useReactiveState'))
          ? ["import { useReactiveState } from '@arkorlab/reactive-state';"]
          : []),
        'export default async function Demo({ label }: { label: string }) {',
        ...body,
        '}',
      ].join('\n'),
    );
    const build = compileApp({ api, authority, srcDir, appDir, outDir });
    return { build, outDir };
  }

  async function component(...body: string[]) {
    return load(await compile(...body));
  }

  async function load({ build, outDir }: Awaited<ReturnType<typeof compile>>) {
    expect(build.refusals).toStrictEqual([]);

    const server = authority ? 'demo.authority.mts' : 'demo.root.tsx';

    expect(build.outputs.get(path.join(outDir, server))).not.toMatch(/useEffect|useRef|document/u);

    writeOutputs(build.outputs, outDir);
    if (!authority) {
      const { default: root } = (await import(path.join(outDir, 'demo.root.tsx'))) as {
        default: (props: { label: string }) => Promise<ReactElement>;
      };
      return async (label: string) => root({ label });
    }
    const { elements } = (await import(path.join(outDir, 'elements.ts'))) as { elements: Elements };
    const { evaluate } = (await import(path.join(outDir, server))) as {
      evaluate: (
        props: { label: string },
        scope: { client: (part: ClientPart) => ClientPart },
      ) => Promise<ClientPart>;
    };
    return async (label: string) => {
      const part = await evaluate({ label }, { client: (input) => input });
      return renderTree(
        { component: 'demo', key: 'it', kind: 'client', part },
        elements,
      ) as ReactElement;
    };
  }

  it('keeps state and effects across early returns after hydration', async () => {
    const demo = await component(
      'const [n, setN] = useState(0);',
      'useEffect(() => { document.title = label + n; }, [label, n]);',
      'if (!label) return null;',
      'if (!n) return <button onClick={() => setN(1)}>Start</button>;',
      'const text = label.repeat(n);',
      'if (n > 1) { return <strong>{text}</strong>; }',
      'else { return <button onClick={() => setN(n + 1)}>{text}</button>; }',
    );
    const { container, onRecoverableError, view } = hydrated(await demo('a'));
    fireEvent.click(view.getByText('Start'));

    expect(document.title).toBe('a1');

    view.rerender(await demo(''));

    expect(container.textContent).toBe('');
    expect(document.title).toBe('1');

    view.rerender(await demo('b'));
    fireEvent.click(view.getByText('b'));

    expect(container.textContent).toBe('bb');
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('checks access before publishing a part, then lets the browser toggle its contents', async () => {
    const { build, outDir } = await compile(
      'if (label === "private") return null;',
      ...(authority
        ? ['const [size] = useReactiveState(label.length);']
        : ['const seed = await Promise.resolve(label.length);', 'const [size] = useState(seed);']),
      'const [open, setOpen] = useState(false);',
      'if (!open) return <button onClick={() => setOpen(true)}>Open</button>;',
      'return <button onClick={() => setOpen(false)}>{label} {size}</button>;',
    );

    expect(build.refusals).toStrictEqual([]);

    writeOutputs(build.outputs, outDir);
    type Props = Record<'label', string>;
    const client = vi.fn(
      ({ props, states }: { props: Props; states: { size: number } }): ClientPart => {
        const size = { value: states.size };
        return { props, slots: {}, states: { size } };
      },
    );
    async function entry(label: string) {
      if (!authority) {
        const { default: root } = (await import(path.join(outDir, 'demo.root.tsx'))) as {
          default: (props: Props) => Promise<ReactElement | null>;
        };
        return root({ label });
      }
      const { evaluate } = (await import(path.join(outDir, 'demo.authority.mts'))) as {
        evaluate: (props: Props, scope: { client: typeof client }) => Promise<ClientPart | null>;
      };
      const part = await evaluate({ label }, { client });
      if (part === null) return null;
      const { elements } = (await import(path.join(outDir, 'elements.ts'))) as {
        elements: Elements;
      };
      return renderTree(
        { component: 'demo', key: 'it', kind: 'client', part },
        elements,
      ) as ReactElement;
    }

    await expect(entry('private')).resolves.toBeNull();
    expect(client).not.toHaveBeenCalled();

    const first = await entry('public');
    assert.isNotNull(first);

    expect(first.props).toMatchObject({
      part: { props: { label: 'public' }, states: { size: { value: 6 } } },
    });

    const { onRecoverableError, view } = hydrated(first);
    fireEvent.click(view.getByText('Open'));
    fireEvent.click(view.getByText('public 6'));

    expect(view.container.textContent).toBe('Open');
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('keeps a hook mounted below the common host of all exits', async () => {
    const demo = await component(
      'const [n, setN] = useState(0);',
      'if (!n) return <div><button onClick={() => setN(1)}>Start</button></div>;',
      'return <div><button onClick={() => setN(n + 1)}>{n}</button></div>;',
    );
    const view = render(await demo(''));
    fireEvent.click(view.getByText('Start'));
    fireEvent.click(view.getByText('1'));

    expect(view.getByText('2').parentElement?.tagName).toBe('DIV');
  });

  it.each(['Done', '{open && "Done"}'])('keeps %s in JSX on a later exit', async (child) => {
    const demo = await component(
      'const [open, setOpen] = useState(false);',
      'if (!open) return <div><button onClick={() => setOpen(true)}>Start</button></div>;',
      `return <div>${child}</div>;`,
    );
    const { container, onRecoverableError, view } = hydrated(await demo(''));
    fireEvent.click(view.getByText('Start'));

    expect(container.textContent).toBe('Done');
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('hydrates a cut across sibling runs and preserves both states, effects and ids', async () => {
    const counter = '<button onClick={() => setCount(count + 1)}>Count {count}</button>';
    const compiled = await compile(
      'const [open, setOpen] = useState(false);',
      authority
        ? 'const [count, setCount] = useReactiveState(0);'
        : 'const [count, setCount] = useState(0);',
      'const id = React.useId();',
      'useEffect(() => { document.title += (open ? "+" : "-") + count; }, [open, count]);',
      'if (open) return <div><button id={id} onClick={() => setOpen(false)}>Close</button>',
      `${counter}</div>;`,
      'return <div><button id={id} onClick={() => setOpen(true)}>Open</button>',
      `${counter}</div>;`,
    );
    const demo = await load(compiled);
    const first = await demo('');
    const html = renderToString(first);

    expect(html).toBe(renderToString(<UnsplitPanel />));
    expect(document.title).toBe('');

    const { onRecoverableError, view } = hydrated(first, html);
    const id = view.getByText('Open').id;
    fireEvent.click(view.getByText('Count 0'));
    fireEvent.click(view.getByText('Open'));

    expect(view.getByText('Close').id).toBe(id);

    fireEvent.click(view.getByText('Count 1'));
    fireEvent.click(view.getByText('Close'));

    expect(view.getByText('Open').id).toBe(id);
    expect(view.getByText('Count 2').parentElement?.tagName).toBe('DIV');
    expect(document.title).toBe('-0-1+1+2-2');
    expect(onRecoverableError).not.toHaveBeenCalled();

    const client = compiled.build.outputs.get(path.join(compiled.outDir, 'demo.client.tsx'));

    expect(client).not.toContain('<div>');
  });

  it('keeps one private counter mounted across changes of the parent branch', async () => {
    const compiled = await compile(
      'const [open, setOpen] = useState(false);',
      'const [count, setCount] = useState(0);',
      `if (open) return ${counterPanel('Close')};`,
      `return ${counterPanel('Open')};`,
    );
    const demo = await load(compiled);
    const { onRecoverableError, view } = hydrated(await demo(''));
    const counter = view.getByText('0');
    fireEvent.click(counter);
    fireEvent.click(view.getByText('Open'));

    expect(view.getByText('1')).toBe(counter);

    fireEvent.click(counter);
    fireEvent.click(view.getByText('Close'));

    expect(view.getByText('2')).toBe(counter);
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(compiled.build.outputs.get(path.join(compiled.outDir, 'demo.client.tsx'))).toContain(
      'function ClientRegion',
    );
  });

  it('restores a reset checkbox on a later exit when a sibling updates', async () => {
    const counter = '<button type="button" onClick={() => setCount(count + 1)}>{count}</button>';
    const demo = await component(
      'const [open, setOpen] = useState(false);',
      'const [done, setDone] = useState(false);',
      'const [count, setCount] = useState(0);',
      'if (!open) return <form><button type="button" onClick={() => setOpen(true)}>Open</button>',
      `${counter}</form>;`,
      'return <form><input type="checkbox" checked={done} onChange={() => setDone(!done)} />',
      `${counter}</form>;`,
    );
    const { container, onRecoverableError } = hydrated(await demo(''));
    const view = within(container);
    fireEvent.click(view.getByText('Open'));
    const checkbox = view.getByRole<HTMLInputElement>('checkbox');
    fireEvent.click(checkbox);

    expect(checkbox.checked).toBe(true);

    checkbox.form?.reset();

    expect(checkbox.checked).toBe(false);

    const button = view.getByText('0');
    fireEvent.click(button);

    expect(button.textContent).toBe('1');
    expect(view.getByRole('checkbox', { checked: true })).toBe(checkbox);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('runs setup and cleanup only after hydration, with a prop read only by the effect', async () => {
    const demo = await component(
      'if (!label) return null;',
      'useEffect(() => {',
      '  document.title += "+" + label;',
      '  return () => { document.title += "-" + label; };',
      '}, [label]);',
      'return null;',
    );
    const first = await demo('a');
    const container = document.createElement('div');
    document.body.append(container);

    expect(renderToString(first)).toBe('');
    expect(document.title).toBe('');

    const view = render(first, { container, hydrate: true });

    expect(document.title).toBe('+a');

    view.rerender(await demo('a'));

    expect(document.title).toBe('+a');

    view.rerender(await demo('b'));

    expect(document.title).toBe('+a-a+b');

    view.unmount();

    expect(document.title).toBe('+a-a+b-b');
  });

  it('retains an initializer constant read again in the effect dependencies', async () => {
    const demo = await component(
      'const initial = label.trim();',
      'const [draft] = useState(initial);',
      'useEffect(() => { document.title = initial; }, [initial]);',
      'return <p>{draft}</p>;',
    );
    const view = render(await demo(' first '));
    view.rerender(await demo(' second '));

    expect(view.container.textContent).toBe('first');
    expect(document.title).toBe('second');
  });

  it('recognizes static React members in the plan as well as at the split', async () => {
    const hooks: boolean[] = [];
    choosePlansWith((_, plan) => {
      for (const statement of plan.owner.keys()) {
        hooks.push(callsHook(statement) && effectful(statement));
      }
      return plan;
    });
    try {
      const { build } = await compile(
        "const field = Hooks['useRef']<HTMLInputElement>(null);",
        "React['useEffect'](() => { field.current?.focus(); }, []);",
        'return <input ref={field} />;',
      );

      expect(build.refusals).toStrictEqual([]);
      expect(hooks).toStrictEqual([true, true]);
    } finally {
      choosePlansWith(undefined);
    }
  });

  it('preserves unconditional inline refs in existing client declarations', async () => {
    const demo = await component(
      'const [value] = useState("search");',
      'const refs = { field: useRef<HTMLInputElement>(null) };',
      'const input = <input ref={useRef<HTMLInputElement>(null)} defaultValue={value} />;',
      'return <section>{input}<input ref={refs.field} /></section>;',
    );
    const view = render(await demo(''));

    expect(view.getAllByRole('textbox')).toHaveLength(2);
  });

  it('accepts a ref in the always-evaluated condition of a ternary', async () => {
    const demo = await component(
      'const [value] = useState("ready");',
      'const shown = useRef(true) ? value : label;',
      'return <output>{shown}</output>;',
    );
    const view = render(await demo('fallback'));

    expect(view.container.textContent).toBe('ready');
  });

  it('keeps a ref in an attribute through nested JSX and type assertions', async () => {
    const demo = await component(
      'useEffect(() => {}, []);',
      'return <><section>{',
      '  <textarea ref={(useRef<HTMLTextAreaElement>(null) as React.Ref<HTMLTextAreaElement>)}></textarea>',
      '}</section></>;',
    );
    const view = render(await demo(''));

    expect(view.getByRole('textbox').tagName).toBe('TEXTAREA');
  });

  it.each([
    'const refs = [useRef(null)];',
    'const current = useRef(label).current;',
    'const current = (useRef(label))["current"];',
    'const ref = Object.freeze(useRef(null));',
    'const refs = [{ field: useRef(null) }];',
    'const input = [<input ref={useRef(null)} />];',
    'const value = String(useRef(null) ? label : "");',
    'const value = <span>{useRef(null)}</span>;',
  ])('requires a direct ref declaration outside the listed positions: %s', async (line) => {
    const { build } = await compile('useEffect(() => {}, []);', line, 'return null;');

    expect(build.refusals[0]?.message).toContain('`useRef` unconditionally in a `const`');
  });

  it.each(['useEffect(() => {}, []);', 'const field = useRef(null);'])(
    'keeps eligible scalars used after a leading client hook: %s',
    async (start) => {
      const demo = await component(
        'const fallback = "Loading";',
        start,
        'const shown = label || fallback;',
        'useEffect(() => { document.title = shown; }, [shown]);',
        'return <p>{label}</p>;',
      );
      render(await demo(''));

      expect(document.title).toBe('Loading');
    },
  );

  it.each([
    ['React.memo', ''],
    ['Hooks.forwardRef', ''],
    ['React.useCallback', ', []'],
    ['React.memo(React.useCallback', ', [])'],
    ['React.useMemo(() => ', '), []'],
    ['React.useMemo(() => { return ', '); }, []'],
    ['React.useMemo(() => value ? ', ') : () => null, [value]'],
  ])('preserves client components wrapped in %s', async (wrapper, deps) => {
    const demo = await component(
      'const [value] = useState("ready");',
      `const Field = ${wrapper}(function Search() {`,
      '  const field = useRef<HTMLInputElement>(null);',
      '  useEffect(() => { field.current?.focus(); }, []);',
      '  return <input ref={field} defaultValue={value} />;',
      `}${deps});`,
      'return <Field />;',
    );
    const view = render(await demo(''));

    expect(document.activeElement).toBe(view.getByRole('textbox'));
  });

  it.each([
    'function Search() { const [text] = useState("ok"); return <input value={text} readOnly />; } return Search;',
    'const Search = () => <input ref={useRef(null)} defaultValue="ok" />; return Search;',
    'return () => <input ref={useRef(null)} defaultValue="ok" />;',
    'return function Search() { const ref = useRef(null); return <input ref={ref} defaultValue="ok" />; };',
    'return () => { const [text] = useState("ok"); useEffect(() => {}, []); return <input value={text} readOnly />; };',
  ])('keeps the child returned by a lazy state initializer: %s', async (factory) => {
    const demo = await component(
      `const [Field] = useState(() => { ${factory} });`,
      'return <Field />;',
    );
    const view = render(await demo(''));

    expect(view.getByDisplayValue('ok')).toBe(view.getByRole('textbox'));
  });

  it('keeps refs in child components returned from a memo factory branch', async () => {
    const demo = await component(
      'const [open] = useState(true);',
      'const Field = React.useMemo(() => {',
      '  if (label) { return function LabeledField() {',
      '    const field = useRef<HTMLInputElement>(null);',
      '    return <input ref={field} defaultValue={label} />;',
      '  }; }',
      '  return function EmptyField() { return <input />; };',
      '}, [label]);',
      'return open ? <Field /> : null;',
    );
    const view = render(await demo('ready'));

    expect(view.getByDisplayValue('ready')).toBe(view.getByRole('textbox'));
  });

  it.each([
    'function Input() { const [value] = useState("ready"); return <input defaultValue={value} />; }',
    'function useText() { return useState("ready")[0]; } function Input() { return <input defaultValue={useText()} />; }',
    'const Input = () => { const ref = useRef(null); useEffect(() => {}, []); return <input ref={ref} defaultValue="ready" />; };',
  ])('keeps a component declared inside a memo factory: %s', async (child) => {
    const demo = await component(
      'const [open] = useState(true);',
      `const Field = React.useMemo(() => { ${child} return Input; }, []);`,
      'return open ? <Field /> : null;',
    );
    const view = render(await demo(''));

    expect(view.getByDisplayValue('ready')).toBe(view.getByRole('textbox'));
  });

  it.each([
    'function Search() { const [text] = useState("ok"); return <input value={text} readOnly />; } return Search;',
    'const Search = () => { const field = useRef(null); return <input ref={field} defaultValue="ok" />; }; return Search;',
  ])('keeps a child returned by an extracted memo factory: %s', async (child) => {
    const demo = await component(
      'const [open] = useState(true);',
      `const makeField = () => { ${child} };`,
      'const Field = React.useMemo(makeField, []);',
      'return open ? <Field /> : null;',
    );
    const view = render(await demo(''));

    expect(view.getByDisplayValue('ok')).toBe(view.getByRole('textbox'));
  });

  it('checks the hooks in an extracted factory without following its use in useMemo', async () => {
    const { build } = await compile(
      'const [open] = useState(true);',
      'const makeField = () => {',
      '  return function Search() { const [text] = useState("ok"); return <input value={text} readOnly />; };',
      '};',
      'const Field = React.useMemo(makeField, []);',
      'return open ? <Field /> : null;',
    );

    expect(build.refusals[0]?.message).toContain("Call React's `useState`");
  });

  it('keeps ordinary returned callbacks that use no hooks', async () => {
    const demo = await component(
      'const [text] = useState("ready");',
      'const makeClick = () => () => { document.title = text; };',
      'return <button onClick={makeClick()}>Save</button>;',
    );
    const view = render(await demo(''));
    fireEvent.click(view.getByRole('button'));

    expect(document.title).toBe('ready');
  });

  it.each([
    ['React.useMemo(() => {', 'return () => setView(<Field />); }, []);'],
    ['() => {', 'setView(<Field />); };'],
  ])(
    'lets React render a child created by an effect setup starting with %s',
    async (begin, end) => {
      const demo = await component(
        'const [view, setView] = useState<React.ReactNode>(null);',
        `const setup = ${begin}`,
        'function Field() { const [text] = useState("ready"); return <p>{text}</p>; }',
        end,
        'useEffect(setup, []);',
        'return <section>{view}</section>;',
      );
      const view = render(await demo(''));

      expect(view.container.textContent).toBe('ready');
    },
  );

  it('keeps a component returned by a state updater inside a memoized setup', async () => {
    const demo = await component(
      'const [View, setView] = useState<React.ComponentType | null>(null);',
      'const setup = React.useMemo(() => {',
      '  function Field() { const [text] = useState("ready"); return <p>{text}</p>; }',
      '  return () => setView(() => Field);',
      '}, []);',
      'useEffect(setup, [setup]);',
      'return View ? <View /> : null;',
    );
    const view = render(await demo(''));

    expect(view.container.textContent).toBe('ready');
  });

  it.each(['', 'function Field(): React.JSX.Element;'])(
    'lets React render a child as JSX inside a memo factory: %s',
    async (signature) => {
      const demo = await component(
        'const [n, setN] = useState(0);',
        'const field = React.useMemo(() => {',
        signature,
        '  function Field() { const ref = useRef<HTMLInputElement>(null); return <input ref={ref} />; }',
        '  return <Field />;',
        '}, []);',
        'return <div>{field}<button onClick={() => setN(n + 1)}>{n}</button></div>;',
      );
      const view = render(await demo(''));
      fireEvent.click(view.getByText('0'));

      expect(view.getByText('1')).toBe(view.getByRole('button'));
    },
  );

  it.each([
    'const Field = React.memo(() => <input ref={useRef(null)} />);',
    'const Field = React.forwardRef(() => { useEffect(() => {}, []); return null; });',
  ])('refuses a wrapped child left on the server: %s', async (field) => {
    const { build } = await compile(field, 'return <Field />;');

    expect(build.refusals[0]?.message).toContain('renders by reference');
  });

  it('starts with a ref and focuses the field without any state', async () => {
    const demo = await component(
      'const field = Hooks.useRef<HTMLInputElement>(null);',
      'React.useEffect(() => { field.current?.focus(); }, []);',
      'return <input ref={field} />;',
    );
    const view = render(<StrictMode>{await demo('')}</StrictMode>);

    expect(document.activeElement).toBe(view.getByRole('textbox'));
  });

  it('keeps the effect on every render of either independent control', async () => {
    const demo = await component(
      'const [a, setA] = useState(0);',
      'sync(() => { document.title += "."; });',
      'const [b, setB] = useState(0);',
      'return <section><h2>Controls</h2>',
      '  <button onClick={() => setA(x => x + 1)}>A{a}</button>',
      '  <button onClick={() => setB(x => x + 1)}>B{b}</button>',
      '</section>;',
    );
    const view = render(await demo(''));
    fireEvent.click(view.getByText('A0'));
    fireEvent.click(view.getByText('B0'));

    expect(document.title).toBe('...');
  });

  it('keeps effect order, local setters and constants captured by a named callback', async () => {
    const demo = await component(
      'const field = useRef<HTMLInputElement>(null);',
      'Hooks.useEffect(() => { document.title += "start"; }, []);',
      'const [value, setValue] = useState(0);',
      'const display = () => { document.title += label + value; };',
      'useEffect(display, [value]);',
      'useEffect(() => { setValue(1); }, []);',
      'return <input ref={field} readOnly value={value} />;',
    );
    render(await demo('v'));

    expect(document.title).toBe('startv0v1');
  });

  it('updates browser-owned state from an effect', async () => {
    const demo = await component(
      authority
        ? 'const [count, setCount] = useReactiveState(0);'
        : 'const [count, setCount] = useState(0);',
      'useEffect(() => { setCount(1); }, []);',
      'return <output>{count}</output>;',
    );
    const view = render(await demo(''));

    expect(view.container.textContent).toBe('1');
  });

  it('keeps cleanup paired with setup when Strict Mode replays a mount', async () => {
    const demo = await component(
      'useEffect(() => { document.title += "+"; return () => { document.title += "-"; }; }, []);',
      'return <span />;',
    );
    const view = render(<StrictMode>{await demo('')}</StrictMode>);

    expect(document.title).toBe('+-+');

    view.unmount();

    expect(document.title).toBe('+-+-');
  });

  it.each([
    'if (label) useEffect(() => {});',
    'for (;;) { useEffect(() => {}); }',
    'const click = () => { useEffect(() => {}); };',
    'useEffect?.(() => {});',
    'useEffect(() => { useRef(null); }, []);',
    'useEffect(function Mount() { useState(0); }, []);',
    'useEffect(() => { return function Cleanup() { useRef(null); }; }, []);',
    'React.useEffect(() => function Cleanup() { useRef(null); }, []);',
    'sync(() => label ? () => { useEffect(() => {}); } : undefined, [label]);',
    'useEffect((label ? () => {} : undefined) ?? (() => () => { useRef(null); }), [label]);',
    'useEffect((label && (() => () => { useRef(null); })) || (() => {}), [label]);',
    'Hooks.useEffect(() => { if (label) return () => { useRef(null); }; }, [label]);',
    'const [n] = useState(0); const layout = React.useLayoutEffect(() => () => { useState(0); }, []);',
    'const [n] = useState(0); const insert = Hooks.useInsertionEffect(() => () => { useRef(null); }, []);',
    'useEffect(() => {}, []); const value = React.useMemo(() => useRef(null), []);',
    'useEffect(() => {}, []); const make = () => () => { useRef(null); };',
    'useEffect(() => {}, []); const make = React.useCallback(() => () => { useEffect(() => {}); }, []);',
    'useEffect(() => {}, []); const f = [label].map(() => () => { useState(0); });',
    'useEffect(() => {}, []); const useMemo = (make) => make(); const Field = useMemo(() => () => { useRef(null); });',
    'useEffect(() => {}, []); const field = label && useRef(null);',
    'useEffect(() => {}, []); const field = label ? useRef(null) : null;',
    'useEffect(() => {}, []); const { field = useRef(null) } = label ? {} : { field: null };',
    'useEffect(() => {}, []); const box = {}; const value = ({ field: box.ref = useRef(null) } = label ? {} : { field: null });',
    'useEffect(() => {}, []); const text = label?.concat(String(useRef(null)));',
    'useEffect(() => {}, []); const text = label.concat?.(String(useRef(null)));',
    'useEffect(() => {}, []); const text = label?.[Number(useRef(null))];',
    'useEffect(() => {}, []); const Box = class { field = useRef(null); };',
    'useEffect(() => {}, []); const Box = class { static { if (label) useRef(null); } };',
    'useEffect(() => {}, []); const click = React.useCallback(() => useRef(null), []);',
    'React?.useEffect(() => {});',
    'const current = useRef(label).current;',
    'if (label) { const field = useRef(null); }',
    'const field = Hooks.useRef?.(null);',
  ])('refuses a hook outside an unconditional statement: %s', async (line) => {
    const { build } = await compile(line, 'return null;');

    expect(build.refusals[0]?.message).toContain('top level');
  });

  it.each([
    ['const [n] = useState(0);', 'alert(n);', 'After the state'],
    ['const [n] = useState(0);', 'other.useEffect(() => {}, []);', 'After the state'],
    ['const [n] = useState(0);', 'React.useLayoutEffect(() => {}, []);', 'After the state'],
    ['const [n] = useState(0);', 'Hooks.useInsertionEffect(() => {}, []);', 'After the state'],
    ['useEffect(() => {}, []);', 'if (label) return null; useEffect(() => {});', 'client branch'],
    [
      'const secret = await Promise.resolve(label);',
      'useEffect(() => { document.title = secret; }, []);',
      'server part',
    ],
    [
      'const [n, setN] = useReactiveState(label);',
      'useEffect(() => { setN("edited"); }, []);',
      authority ? 'setter' : 'requires an authority',
    ],
  ])('keeps the browser restrictions after %s', async (start, line, reason) => {
    const { build } = await compile(start, line, 'return null;');

    expect(build.refusals[0]?.message).toContain(reason);
  });

  it.runIf(authority)(
    'explains why a stateless client cannot be a shared child or a shell',
    async () => {
      const child = await compile('const field = useRef(null);', 'return <input ref={field} />;');
      const root = await compile('useEffect(() => {}, [Date.now()]);', 'return null;');

      expect(child.build.manifest?.components['demo']?.unshared).toContain('client part');
      expect(root.build.manifest?.routes[0]).toMatchObject({
        unshelled: expect.stringContaining('client part'),
      });
    },
  );

  it.runIf(authority).each([
    ['useEffect(() => { document.title = String(Date.now()); }, []);', true],
    ['useEffect(() => {}, [Date.now()]);', false],
  ] as const)('checks render-time dependencies for sharing in %s', async (line, shared) => {
    const { build } = await compile(line, 'return <p>{label}</p>;');

    expect(build.refusals).toStrictEqual([]);
    expect(build.manifest?.routes[0]).toMatchObject({ shared });
  });
});
