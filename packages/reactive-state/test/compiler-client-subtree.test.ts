import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import type { ClientPartProps } from '../src/react/state.ts';
import { application, output, typeCheck } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A component whose props' type a module of the application's declares, and which renders `button`. */
function cardOf(button: string): string {
  return [
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    "import type { CardProps } from '@/types/card';",
    'export default function Card({ first, label }: CardProps) {',
    '  const [open, setOpen] = useReactiveState(first);',
    `  return ${button};`,
    '}',
    '',
  ].join('\n');
}

describe('automatic JSX client component extraction', () => {
  const { apps, compile } = compilerApplications();

  it('passes only the authority states to CounterAccess and keeps its caption in the view', () => {
    const root = fileURLToPath(new URL('../../../fixtures/next-reactive-state/', import.meta.url));
    const app = {
      appDir: path.join(root, 'app'),
      out: path.join(root, '.reactive'),
      root,
      src: path.join(root, 'reactive'),
      tsconfig: path.join(root, 'tsconfig.json'),
    };
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const view = output(compiled, app, 'counter-access.view.tsx');
    const client = output(compiled, app, 'counter-access.client.tsx');

    expect(view).toContain('<Client states={part.states} />');
    expect(view).toContain('Bob may edit this counter');
    expect(client).toContain('stateOf<States["bob"]>(part, "bob")');
    expect(client).toContain('<Checkbox checked={bob} onCheckedChange={setBob} />');
    expect(client).not.toContain('Bob may edit this counter');
  });

  it('hands a client that reads states alone the states, and every other its part', async () => {
    const state =
      'const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, "t1")).title);';
    const control = '<TextInput value={title} onChange={setTitle} />';
    const fixed = '<Commands projectId="p1" id="t1" />';
    const site = '<Commands projectId="p1" id={title} />';
    const initial = 'const [title, setTitle] = useReactiveState(id);';
    const retained = '<TextInput aria-label={id} value={title} onChange={setTitle} />';
    const captured =
      '<TextInput value={title} onChange={() => setTitle(Object.keys(part).join())} />';
    const evaluated =
      '<TextInput value={title} onChange={() => setTitle(Object.keys(eval("part")).join())} />';
    const ownArguments =
      '<TextInput value={title} onChange={function () { setTitle(arguments[0]); }} />';
    const cases = {
      retained: [state, retained],
      site: [initial, control + site],
      captured: [state, captured],
      retainedSlot: [state, retained + fixed],
      capturedSlot: [state, captured + fixed],
      evaluatedSlot: [state, evaluated + fixed],
      argumentsSlot: [state, ownArguments + fixed],
      occupied: [state, control],
    } as const;
    const projected = {
      hook: [
        'const [estimate, increase] = useEstimate(db.todos.where(eq(todos.id, "t1")).estimate, 1);',
        '<button onClick={increase}>{estimate}</button>',
      ],
      initial: [initial, control],
      multiple: [
        `${state}\n  const [done] = useReactiveState(db.todos.where(eq(todos.id, "t1")).completed);`,
        '<TextInput value={done ? title : ""} onChange={setTitle} />',
      ],
      slot: [state, control + fixed],
    } as const;
    const files = Object.fromEntries(
      Object.entries({ ...cases, ...projected }).map(([name, [declaration, children]]) => {
        return [
          `components/${name}.reactive.tsx`,
          [
            "import { eq } from 'drizzle-orm';",
            "import { useReactiveState } from '@arkorlab/reactive-state';",
            "import { db } from '@/db';",
            "import { todos } from '@/schema';",
            "import { TextInput } from '@/ui';",
            "import Commands from '@/components/todo-commands.reactive';",
            "import { useEstimate } from '@/hooks/use-estimate';",
            'export default function Control({ id }: { id: string }) {',
            `  ${declaration}`,
            `  return <section className="control">${children}</section>;`,
            '}',
          ].join('\n'),
        ];
      }),
    );
    const app = await application(files);
    apps.push(app);
    await mkdir(path.join(app.out, 'components'), { recursive: true });
    await writeFile(path.join(app.out, 'components/occupied.view.tsx'), 'export default 1;');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'components/initial.client.tsx')).toContain(
      'localOf<States["title"]>(part, "title")',
    );

    for (const name of Object.keys(projected)) {
      expect(output(compiled, app, `components/${name}.view.tsx`)).toContain(
        '<Client states={part.states} />',
      );
    }

    for (const name of Object.keys(cases)) {
      expect(output(compiled, app, `components/${name}.client.tsx`)).toContain(
        '({ part }: ClientPartProps)',
      );
    }
    for (const name of ['retained', 'captured']) {
      expect(output(compiled, app, `components/${name}.view.tsx`)).toContain('<Client part=');
    }
    for (const name of ['retainedSlot', 'capturedSlot', 'evaluatedSlot', 'argumentsSlot']) {
      expect(output(compiled, app, `components/${name}.view.tsx`)).toContain(
        '<Client part={{ ...part, slots: {} }} />{part.slots["s0"]}',
      );
    }

    expect(output(compiled, app, 'components/site.view.tsx')).toContain('<Client part={part} />');
    expect(compiled.outputs.has(path.join(app.out, 'components/occupied.view.tsx'))).toBe(false);
  });

  it('keeps only the interactive JSX subtree in the client module', async () => {
    const app = await application({
      'components/counter-card.reactive.tsx': [
        "import {useState} from 'react';",
        'export default function CounterCard() {',
        '  const [count, setCount] = useState(0);',
        '  return (',
        '    <section className="card">{/* This heading labels the controls. */}<h2>Counter &amp; controls</h2>',
        '      <div><label data-testid="label">Count: <button onClick={() => setCount(count + 1)}>{count}</button></label></div>',
        '      <p>One click adds one.</p>',
        '    </section>',
        '  );',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/counter-card.client.tsx');

    expect(client).toContain('<button onClick={() => setCount(count + 1)}>{count}</button>');
    expect(client).not.toContain('Counter &amp; controls');
    expect(client).not.toContain('<label');

    const view = output(compiled, app, 'components/counter-card.view.tsx');

    expect(view).toContain('<h2>Counter &amp; controls</h2>');
    expect(view).toContain('<label data-testid="label">Count: ');
    expect(view).toContain('<p>One click adds one.</p>');
    expect(view).not.toContain('setCount');
  });

  it('preserves TypeScript directives with the JSX they apply to', async () => {
    const button = '<button unexpected={1} onClick={() => setCount(count + 1)}>{count}</button>';
    const cases = {
      block: [
        '  return <section>',
        '    {/* @ts-expect-error Unsupported property */}',
        `    ${button}`,
        '  </section>;',
      ],
      line: ['  // @ts-ignore Unsupported property', `  return <section>${button}</section>;`],
    };
    const files = Object.fromEntries(
      Object.entries(cases).map(([name, body]) => {
        return [
          `components/directive-${name}.reactive.tsx`,
          [
            "import {useState} from 'react';",
            'export default function Counter() {',
            '  const [count,setCount] = useState(0);',
            ...body,
            '}',
          ].join('\n'),
        ];
      }),
    );
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);
    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(checked.stdout + checked.stderr).toBe('');
    expect(checked.status).toBe(0);
  });

  it('keeps renamed text in the view and sends the values used by the client', async () => {
    const button = '<button onClick={() => setDraft(reset)}>{draft}</button>';
    const label = '{label} / {reset} / {initial} / {sample}';
    const app = await application({
      'components/labelled-input.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function LabelledInput({ heading: label, reset, initial, sample }: {',
        '  heading: string; reset: string; initial: string; sample: string;',
        '}) {',
        '  const [draft, setDraft] = useState<typeof sample>(initial);',
        `  return <label>${label}: ${button}</label>;`,
        '}',
      ].join('\n'),
      'components/echo.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Echo({ location, echo }: { location: string; echo: typeof location }) {',
        "  const [message, setMessage] = useState('');",
        '  return <label>{location}<button onClick={() => setMessage(echo.toUpperCase())}>{message}</button></label>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/labelled-input.client.tsx');

    expect(client).not.toMatch(/\bheading\b|<label>/u);
    expect(client).toContain('useState<string>(initial)');
    expect(client).toContain(button);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);

    const { default: renderView } = (await import(
      path.join(app.out, 'components/labelled-input.view.tsx')
    )) as {
      default: (props: ClientPartProps) => ReactElement<{ children: ReactNode }>;
    };
    const props = {
      heading: 'Heading',
      reset: 'Reset',
      initial: '',
      sample: 'Sample',
      ['__proto__']: 'own',
    };
    const part = { props, slots: {}, states: {} };
    const view = renderView({ part });
    const children = Children.toArray(view.props.children);
    const control = children.find((child) => isValidElement(child));

    expect(view.type).toBe('label');
    expect(children.filter((child) => typeof child === 'string').join('')).toBe(
      'Heading / Reset /  / Sample: ',
    );
    expect(control?.props).toStrictEqual({ reset: 'Reset', initial: '' });
  });

  it('places text beside an existing fixed slot and preserves the original client on a view collision', async () => {
    const source = [
      "import { useState } from 'react';",
      "import Commands from '@/components/todo-commands.reactive';",
      'export default function Label({ caption }: { caption: string }) {',
      '  const [open, setOpen] = useState(false);',
      '  return <section>{caption} Commands <button onClick={() => setOpen(!open)}>Toggle</button>',
      '    <Commands projectId="p" id="fixed" /></section>;',
      '}',
    ].join('\n');
    const app = await application({
      'components/label.reactive.tsx': source,
      'components/collision.reactive.tsx': source,
    });
    apps.push(app);
    await mkdir(path.join(app.out, 'components'), { recursive: true });
    await writeFile(path.join(app.out, 'components/collision.view.tsx'), 'export default 1;');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const view = output(compiled, app, 'components/label.view.tsx');
    const client = output(compiled, app, 'components/label.client.tsx');

    expect(view).toContain('part.slots["s0"]');
    expect(client).toContain('<button onClick={() => setOpen(!open)}>Toggle</button>');
    expect(client).not.toMatch(/caption|slotOf/u);

    const fallback = output(compiled, app, 'components/collision.client.tsx');

    expect(compiled.outputs.has(path.join(app.out, 'components/collision.view.tsx'))).toBe(false);
    expect(fallback).toContain('<section>{caption} Commands ');
    expect(fallback).toContain('slotOf(part, "s0")');
    expect(fallback).toContain('const { caption } = part.props');
  });

  it('keeps text in the client when its prop type, expression, or enclosing JSX is unsupported', async () => {
    const button = '<button onClick={() => setOpen(!open)}>Toggle</button>';
    const value = '{value}';
    const section = `<section>${value}${button}</section>`;
    const typedEval = "((eval as <T>(source: string) => T)<string>)('value')";
    const cases = {
      optional: ['value', 'value?: string', section],
      union: ['value', 'value: string | number', section],
      number: ['value', 'value: number', section],
      alias: ['value', 'value: Caption', section],
      call: ['value', 'value: string', `<section>{value.trim()}${button}</section>`],
      attribute: ['value', 'value: string', `<section title=${value}>${button}</section>`],
      evaluate: [
        'value',
        'value: string',
        `<section>${value}${button}<button onClick={() => setOpen(eval('value') === '')}>Read</button></section>`,
      ],
      instantiated: [
        'value',
        'value: string',
        `<section>${value}${button}<button onClick={() => setOpen(${typedEval} === '')}>Read</button></section>`,
      ],
      assignment: [
        'value',
        'value: string',
        `<section>${value}${button}<button onClick={() => { value = "updated"; }}>Change</button></section>`,
      ],
      site: [
        'value',
        'value: string',
        `<section>${value}${button}<Commands projectId="p" id={open ? "a" : "b"} /></section>`,
      ],
      constructor: ['constructor: value', 'constructor: string', section],
      proto: ['__proto__: value', '__proto__: string', section],
      inherited: ['toString: value', 'toString: string', section],
      repeated: ['title: value, title: other', 'title: string', section],
    } as const;
    const files = Object.fromEntries(
      Object.entries(cases).map(([name, [binding, type, jsx]]) => {
        return [
          `components/text-${name}.reactive.tsx`,
          [
            "import { useReactiveState } from '@arkorlab/reactive-state';",
            ...(name === 'alias' ? ["import type { Caption } from '@/caption';"] : []),
            ...(name === 'site'
              ? ["import Commands from '@/components/todo-commands.reactive';"]
              : []),
            `export default function Label({ ${binding} }: { ${type} }) {`,
            '  const [open, setOpen] = useReactiveState(false);',
            `  return ${jsx};`,
            '}',
          ].join('\n'),
        ];
      }),
    );
    const app = await application({
      ...files,
      'caption.ts': 'export type Caption = string;',
      'components/existing.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Existing({ value }: { value: string }) {',
        '  const [open] = useState(false);',
        '  return <section><h2>{value}</h2></section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of Object.keys(cases)) {
      const base = path.join('components', `text-${name}`);

      expect(compiled.outputs.has(path.join(app.out, `${base}.view.tsx`))).toBe(false);
      expect(output(compiled, app, `${base}.client.tsx`)).toContain(button);
    }

    expect(output(compiled, app, 'components/existing.client.tsx')).toContain('<h2>{value}</h2>');
    expect(output(compiled, app, 'components/existing.view.tsx')).toContain(
      '<section><Client part={part} /></section>',
    );
  });

  it('keeps a nested attributed wrapper with dependent siblings inside one client', async () => {
    const siblings =
      '<output>{count}</output><button onClick={() => setCount(count + 1)}>Add</button>';
    const app = await application({
      'components/controls.reactive.tsx': [
        "import {useState} from 'react';",
        'export default function Controls() {',
        '  const [count,setCount] = useState(0);',
        `  return <><h2>More options</h2><section className="controls">${siblings}</section></>;`,
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/controls.client.tsx');

    // A private unit owns the count, whose change renders the wrapper no more.
    expect(client).toContain('return <section className="controls"><ClientRegion /></section>;');
    expect(client).toContain(`return <>${siblings}</>;`);

    const view = output(compiled, app, 'components/controls.view.tsx');

    expect(view).toContain('<><h2>More options</h2><Client /></>');
  });

  it('extracts a single run of siblings and preserves the JSX between its ends', async () => {
    const run = [
      '{shown && <output>{count}</output>}  {/* separator */}<b> and </b>',
      '    <button onClick={() => setCount(count + 1)}>Add</button>{shown && <span>Open</span>}',
    ].join('\n');
    const app = await application({
      'components/controls.reactive.tsx': [
        "import {useState} from 'react';",
        'export default function Controls() {',
        '  const [count,setCount] = useState(0);',
        '  const shown = count > 0;',
        `  return <section>Before ${run} after</section>;`,
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/controls.client.tsx');
    const fixed = '<b> and </b>';

    // The text beside the run stays in the view, out of the client's module.
    expect(client).toContain(`return <ClientRegion>${fixed}</ClientRegion>;`);
    expect(client).toContain(`return <>${run.replace(fixed, '{fixedMarkup}')}</>;`);

    const view = output(compiled, app, 'components/controls.view.tsx');

    expect(view).toContain('<section>Before <Client /> after</section>');
    expect(view).not.toContain('setCount');
  });

  it('moves an attributed root around one client that renders both controls and results', async () => {
    const label =
      '<label><input type="checkbox" checked={hide} onChange={() => setHide(!hide)} />Hide done</label>';
    const results = '<ul>{shown.map(task => <li key={task}>{task}</li>)}</ul>';
    const run = `${label}\n      {/* Results */}\n      ${results}`;
    const app = await application({
      'components/filter.reactive.tsx': [
        "import {useState} from 'react';",
        'export default function Filter({ tasks }: { tasks: string[] }) {',
        '  const [hide, setHide] = useState(false);',
        '  const shown = hide ? tasks.filter(task => task !== "done") : tasks;',
        `  return <section className="filter">\n      ${run}\n    </section>;`,
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/filter.client.tsx');

    expect(client).toContain(`return <>${run}</>;`);
    expect(client).toContain('const shown = hide ? tasks.filter');
    expect(client).not.toContain('<section');
    expect(output(compiled, app, 'components/filter.view.tsx')).toMatch(
      /<section className="filter">\s*<Client part=\{part\} \/>\s*<\/section>/u,
    );
    expect(output(compiled, app, 'elements.ts')).toContain("from './components/filter.view.tsx'");
  });

  it('moves a static parent around one state owner and retains the client where a cut cannot be proved', async () => {
    const button = '<button onClick={() => setCount(count + 1)}>{count}</button>';
    const count = '{count}';
    const interior = `${button}<p>Static</p>${button}`;
    const cases = {
      cast: `(<div>${button}</div>) as React.ReactNode`,
      conditional: `<section>{count > 0 && ${button}}</section>`,
      guards: `<section><h2>Count</h2>{count && <output>${count}</output>}{count && ${button}}</section>`,
      custom: `<my-panel>${button}</my-panel>`,
      form: `<form><h2>Count</h2><output>${count}</output>${button}</form>`,
      keyed: `<section key=${count}><h2>Count</h2><output>${count}</output>${button}</section>`,
      expression: `<section><h2>Count</h2>${button}{count > 0 && <span>Open</span>}</section>`,
      props: `<div title={String(count)}>${button}</div>`,
      spread: `<div {...{ title: 'Count' }}>${button}</div>`,
      styled:
        "<div><button onClick={() => setCount(0)}>{count}<style jsx>{'button { color: red }'}</style></button></div>",
      svg: '<svg><circle onClick={() => setCount(count + 1)} /></svg>',
      guard: `<section className="card">${button}{count && ${button}}</section>`,
      parentRead: `<section data-count=${count}>${interior}</section>`,
    };
    const fixedMarkup = '{fixedMarkup}';
    // Of the cases whose state a private unit of the client owns: what the client returns, and the
    // unit. The view keeps the host of no attribute above the heading of the two whose runs end in
    // a value in braces; every other case is one client, as before.
    const owned: Partial<Record<string, readonly [client: string, unit: string]>> = {
      guards: [
        '<><h2>Count</h2><ClientRegion /></>',
        `<>{count && <output>${count}</output>}{count && ${button}}</>`,
      ],
      custom: ['<my-panel><ClientRegion /></my-panel>', button],
      form: [
        '<form><h2>Count</h2><ClientRegion /></form>',
        `<><output>${count}</output>${button}</>`,
      ],
      keyed: [
        '<ClientRegion><h2>Count</h2></ClientRegion>',
        `<section key=${count}>${fixedMarkup}<output>${count}</output>${button}</section>`,
      ],
      expression: [
        '<><h2>Count</h2><ClientRegion /></>',
        `<>${button}{count > 0 && <span>Open</span>}</>`,
      ],
      svg: ['<svg><ClientRegion /></svg>', '<circle onClick={() => setCount(count + 1)} />'],
      guard: [
        '<section className="card"><ClientRegion /></section>',
        `<>${button}{count && ${button}}</>`,
      ],
      parentRead: [
        '<ClientRegion><p>Static</p></ClientRegion>',
        `<section data-count=${count}>${button}${fixedMarkup}${button}</section>`,
      ],
    };
    const viewed: Partial<Record<string, string>> = {
      expression: '  return <section><Client /></section>;',
      guards: '  return <section><Client /></section>;',
    };
    const card = '<section className="card"><Client /></section>';
    // Repeated instances can share the props object carrying this string in Flight.
    const sharedText =
      '<div><button onClick={inc}>{label}</button><p>Static</p><button onClick={inc}>{n}</button></div>';
    const projected = [
      ['interior', card, interior],
      ['multiple', '<section><Client /></section>', `<strong>${count}</strong>${button}`],
      [
        'trivia',
        '<section>\n  {/* count */}<Client />\n</section>',
        `<strong>${count}</strong>\n  ${button}`,
      ],
      ['direct', card, `${button}${count}${button}`],
      ['fragment', card, `${button}<>${button}</>`],
      ['text', card, `${button} / ${button}`],
      ['space', card, `${button}{' '}${button}`],
      ['emptyClass', '<section className=""><Client /></section>', button + button],
      ['encodedSpace', '<section className="&#32;"><Client /></section>', button + button],
    ] as const;
    // The run of the one whose count a private unit owns, beside the markup the client makes for it.
    const parted: Partial<Record<string, string>> = {
      interior: `${button}${fixedMarkup}${button}`,
    };
    const app = await application({
      'components/shared-text.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Panel({ label }: { label: string }) {',
        '  const [n, setN] = useState(0);',
        '  const inc = () => setN(n + 1);',
        `  return ${sharedText};`,
        '}',
      ].join('\n'),
      ...Object.fromEntries(
        [
          ...Object.entries(cases),
          ...projected.map(
            ([id, view, range]) => [id, view.replace('<Client />', () => range)] as const,
          ),
        ].map(([id, result]) => {
          return [
            `components/${id}.reactive.tsx`,
            [
              "import {useState} from 'react';",
              'export default function Counter() {',
              '  const [count,setCount] = useState(0);',
              `  return ${result};`,
              '}',
            ].join('\n'),
          ];
        }),
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    expect(output(compiled, app, 'components/shared-text.client.tsx')).toContain(sharedText);
    expect(compiled.outputs.has(path.join(app.out, 'components/shared-text.view.tsx'))).toBe(false);

    for (const [id, view, range] of projected) {
      expect(output(compiled, app, `components/${id}.view.tsx`)).toContain(view);

      const owner = output(compiled, app, `components/${id}.client.tsx`);

      expect(owner).toContain(`return <>${parted[id] ?? range}</>;`);
      expect(owner.match(/useState\(0\)/gu)).toHaveLength(1);
    }

    expect(output(compiled, app, 'components/interior.client.tsx')).toContain(
      'return <ClientRegion><p>Static</p></ClientRegion>;',
    );

    for (const [id, result] of Object.entries(cases)) {
      const client = output(compiled, app, `components/${id}.client.tsx`);
      const view = compiled.outputs.get(path.join(app.out, 'components', `${id}.view.tsx`)) ?? '';
      const returned = owned[id] ?? [result];

      expect({
        missing: returned.filter((text) => !client.includes(text)),
        states: client.match(/useState\(0\)/gu)?.length,
        view: view.split('\n').find((line) => line.startsWith('  return ')),
      }).toStrictEqual({ missing: [], states: 1, view: viewed[id] });
    }
  });

  it('lifts a nested fixed slot and keeps a dynamic site inside the client', async () => {
    const files = Object.fromEntries(
      ['slot', 'site'].map((id) => {
        const childId = id === 'slot' ? '"fixed"' : '{selected}';
        return [
          `components/with-${id}.reactive.tsx`,
          [
            "import {useReactiveState} from '@arkorlab/reactive-state';",
            "import Commands from '@/components/todo-commands.reactive';",
            'export default function Board() {',
            "  const [selected,setSelected] = useReactiveState<string>('first');",
            '  return <section><h2>Board</h2><div>',
            '    <button onClick={() => setSelected("second")}>{selected}</button>',
            `    <Commands projectId="p" id=${childId} />`,
            '  </div></section>;',
            '}',
          ].join('\n'),
        ];
      }),
    );
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const slot = output(compiled, app, 'components/with-slot.client.tsx');

    expect(slot).toContain('return <button');
    expect(slot).not.toMatch(/slotOf|Commands|<h2>|<div>/u);
    expect(output(compiled, app, 'components/with-slot.view.tsx')).toContain(
      [
        '<section><h2>Board</h2><div>',
        '    <Client />',
        '    {part.slots["s0"]}',
        '  </div></section>',
      ].join('\n'),
    );

    const site = output(compiled, app, 'components/with-site.client.tsx');

    expect(site).toContain('return <div>');
    expect(site).toContain('sites.of("d0", { selected })');
    expect(site).not.toContain('<h2>');
    expect(output(compiled, app, 'components/with-site.view.tsx')).toContain(
      '<section><h2>Board</h2><Client part={part} /></section>',
    );
  });

  it('resolves the client an application registers in the view of today’s public plan', async () => {
    // The directive keeps today's plan, of two units around the child: the generic planner takes none
    // that draws the JSX in more than the one place where a tool's directive stands.
    const app = await application({
      'components/panel.reactive.tsx': [
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import Commands from '@/components/todo-commands.reactive';",
        'export default function Panel() {',
        '  const [a, setA] = useReactiveState(0);',
        '  const [b, setB] = useReactiveState(0);',
        '  // eslint-disable-next-line react/button-has-type',
        '  return (',
        '    <section>',
        '      <button onClick={() => setA(a + 1)}>{a}</button>',
        '      <Commands projectId="p" id="fixed" />',
        '      <button onClick={() => setB(b + 1)}>{b}</button>',
        '    </section>',
        '  );',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const view = output(compiled, app, 'components/panel.view.tsx');

    expect(view).toContain("import Registered from './panel.client';");
    expect(view).toContain(
      [
        '    <section>',
        '      <FirstControl />',
        '      {part.slots["s0"]}',
        '      <SecondControl />',
        '    </section>',
      ].join('\n'),
    );
    expect(view.trimEnd().split('\n').at(-1)).toBe(
      'export default (Object.is(Registered, Client) ? View : Registered) as typeof View;',
    );
  });

  it('imports the named type of its props where it reads one of them, or names the type itself', async () => {
    const app = await application({
      'components/reads-none.reactive.tsx': cardOf(
        "<button onClick={() => setOpen('x')}>{open}</button>",
      ),
      'components/reads-one.reactive.tsx': cardOf(
        '<button onClick={() => setOpen(label)}>{open}</button>',
      ),
      'components/names-it.reactive.tsx': cardOf(
        "<button onClick={() => { const next: CardProps['first'] = 'x'; setOpen(next); }}>{open}</button>",
      ),
      'types/card.ts':
        'export interface CardProps {\n  readonly first: string;\n  readonly label: string;\n}\n',
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const imported = "import type { CardProps } from '@/types/card';";

    expect(output(compiled, app, 'components/reads-one.client.tsx')).toContain(imported);
    expect(output(compiled, app, 'components/names-it.client.tsx')).toContain(imported);

    // The application's configuration sets `noUnusedLocals`, which refuses an import no code reads.
    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect(checked.stdout).toBe('');
    expect(checked.status).toBe(0);
  });

  it('keeps direct reactive children in one site owner and falls back for unsupported wrappers', async () => {
    const fixed = '<Commands projectId="p" id="fixed" />';
    const site = '<Commands projectId="p" id={selected} />';
    const button = '<button onClick={() => setSelected("second")}>{selected}</button>';
    const selection = '{selected}';
    const childSlot = '{children}';
    const children = fixed + button + site;
    const root = `<section className="board">${children}</section>`;
    const nested = `<div>${children}</div>`;
    const heading = '<h2>Board</h2>';
    const edges = `<section>${heading}{/* controls */}${nested}<footer>End</footer></section>`;
    const fallbacks = {
      collision: root,
      directive: `/* @ts-ignore */\n    ${root}`,
      nested: `<main>${root}</main>`,
      attribute: `<section data-selected=${selection}>${children}</section>`,
      keyed: `<section className="board" key=${selection}>${children}</section>`,
      ref: `<section className="board" ref={() => {}}>${children}</section>`,
      singular: `<section className="board">${site}</section>`,
      static: `<section className="board">${button}<p>Commands</p>${site}</section>`,
      text: `<section className="board">${button} / ${site}</section>`,
      expression: `<section className="board">${childSlot}${button}${site}</section>`,
      outsideSlot: `<main>${heading}${fixed}<div>${button}${site}</div></main>`,
      twoBranches: `<main>${heading}<div>${button}</div><div>${site}</div></main>`,
      bareText: `<main>Board${nested}</main>`,
      renderedSpace: `<main>${heading} ${nested}</main>`,
      fragmentBranch: `<main>${heading}<>${nested}</></main>`,
      guardedBranch: `<main>${heading}{selected && <div>${button}${site}</div>}</main>`,
      keyedBranch: `<main>${heading}<div key=${selection}>${children}</div></main>`,
    };
    const app = await application(
      Object.fromEntries(
        Object.entries({ direct: root, edges, ...fallbacks }).map(([name, jsx]) => {
          return [
            `components/board-${name}.reactive.tsx`,
            [
              "import type { ReactNode } from 'react';",
              "import { useReactiveState } from '@arkorlab/reactive-state';",
              "import Commands from '@/components/todo-commands.reactive';",
              'export default function Board({ children }: { children: ReactNode }) {',
              "  const [selected, setSelected] = useReactiveState<string>('first');",
              `  return (${jsx});`,
              '}',
            ].join('\n'),
          ];
        }),
      ),
    );
    apps.push(app);
    await mkdir(path.join(app.out, 'components'), { recursive: true });
    await writeFile(path.join(app.out, 'components/board-collision.view.tsx'), 'export default 1;');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const rewritten = (jsx: string): string => {
      return jsx
        .replace(fixed, '{slotOf(part, "s0")}')
        .replace(childSlot, '{slotOf(part, "s0")}')
        .replace(site, '{sites.of("d0", { selected })}');
    };

    expect(output(compiled, app, 'components/board-direct.client.tsx')).toContain(
      `return <>${rewritten(children)}</>;`,
    );
    expect(output(compiled, app, 'components/board-direct.view.tsx')).toContain(
      '<section className="board"><Client part={part} /></section>',
    );
    expect(output(compiled, app, 'components/board-edges.client.tsx')).toContain(
      `return ${rewritten(nested)};`,
    );
    expect(output(compiled, app, 'components/board-edges.view.tsx')).toContain(
      edges.replace(nested, '<Client part={part} />'),
    );

    for (const [name, jsx] of Object.entries(fallbacks)) {
      const id = `components/board-${name}`;

      expect(compiled.outputs.has(path.join(app.out, `${id}.view.tsx`))).toBe(false);
      expect(output(compiled, app, `${id}.client.tsx`)).toContain(rewritten(jsx));
    }
  });

  it('keeps the keyed site map under its original host before a static footer', async () => {
    const app = await application({
      'components/site-list.reactive.tsx': [
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import Commands from '@/components/todo-commands.reactive';",
        'export default function Board() {',
        '  const [items, setItems] = useReactiveState([{ id: "first" }]);',
        '  return <main><article>',
        '    <button onClick={() => setItems([{ id: "next" }])}>Next</button>',
        '    {items.map(item => <Commands key={item.id} projectId="p" id={item.id} />)}',
        '  </article><footer>End</footer></main>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/site-list.client.tsx');

    expect(client).toContain('return <article>');
    expect(client).toContain(
      'items.map(item => sites.item("d0", { items }, { item: item, key: item.id }))',
    );
    expect(output(compiled, app, 'components/site-list.view.tsx')).toContain(
      '<main><Client part={part} /><footer>End</footer></main>',
    );
  });

  it('places fixed slots outside the client and retains their reads when a cut is unavailable', async () => {
    const fixed = '<Commands projectId="p" id="fixed" />';
    const dynamic = '<Commands projectId="p" id={selected} />';
    const button = '<button onClick={() => setSelected("second")}>{selected}</button>';
    const selectedRead = '{selected}';
    const fallbacks = {
      collision: button + fixed,
      interior: button + fixed + button,
      mixed: fixed + button + dynamic,
      deep: `${button}<aside><footer>${fixed}</footer></aside>`,
      keyed: `${button}<footer key="commands">${fixed}</footer>`,
      ref: `${button}<footer ref={() => {}}>${fixed}</footer>`,
      spread: `${button}<footer {...{ title: "Commands" }}>${fixed}</footer>`,
      attribute: `${button}<footer title=${selectedRead}>${fixed}</footer>`,
      custom: `${button}<Disclosure title="Commands">${fixed}</Disclosure>`,
      keptElement: `<h2>Commands</h2><footer>${selectedRead}${fixed}</footer>`,
      keptSiblings: `<h2>Commands</h2>${button}<footer>${fixed}</footer>${button}`,
    };
    const cases = {
      ...fallbacks,
      fragment: `${button}<>${fixed}</>`,
      edges: fixed + button + fixed,
      nested: `${fixed}${button}<footer aria-label="Commands">Before &amp; after: {/* kept */}{${fixed}} end</footer>`,
    };
    const files = Object.fromEntries(
      Object.entries(cases).map(([name, children]) => {
        return [
          `components/${name}.reactive.tsx`,
          [
            "import {useReactiveState} from '@arkorlab/reactive-state';",
            "import Commands from '@/components/todo-commands.reactive';",
            ...(name === 'custom' ? ["import Disclosure from '@/controls/disclosure';"] : []),
            'export default function Board() {',
            "  const [selected,setSelected] = useReactiveState<string>('first');",
            `  return <section>${children}</section>;`,
            '}',
          ].join('\n'),
        ];
      }),
    );
    const app = await application(files);
    apps.push(app);
    await mkdir(path.join(app.out, 'components'), { recursive: true });
    await writeFile(path.join(app.out, 'components/collision.view.tsx'), 'export default 1;');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/edges.client.tsx');
    const view = output(compiled, app, 'components/edges.view.tsx');

    expect(client).toContain(button);
    expect(client).not.toMatch(/slotOf|Commands|<section>/u);
    expect(view).toContain('<section>{part.slots["s0"]}<Client />{part.slots["s1"]}</section>');
    expect(view).not.toMatch(/Commands|selected/u);

    const views = {
      nested:
        '<section>{part.slots["s0"]}<Client /><footer aria-label="Commands">Before &amp; after: {/* kept */}{part.slots["s1"]} end</footer></section>',
      fragment: '<section><Client /><>{part.slots["s0"]}</></section>',
    };
    for (const [name, markup] of Object.entries(views)) {
      const owner = output(compiled, app, `components/${name}.client.tsx`);

      expect({
        client: owner,
        retainsSlot: /slotOf|<footer/u.test(owner),
        view: output(compiled, app, `components/${name}.view.tsx`),
      }).toStrictEqual({
        client: expect.stringContaining(button),
        retainsSlot: false,
        view: expect.stringContaining(markup),
      });
    }

    for (const name of Object.keys(fallbacks)) {
      const fallback = output(compiled, app, `components/${name}.client.tsx`);

      expect({
        client: fallback,
        hasView: compiled.outputs.has(path.join(app.out, 'components', `${name}.view.tsx`)),
      }).toStrictEqual({ client: expect.stringContaining('slotOf(part, "s0")'), hasView: false });
    }
  });

  it('places fixed slots beside owners that read a global or a local before initialization', async () => {
    const inputProps = 'value={label} onChange={setDraft}';
    const editor = (declarations: string, tag = 'TextInput'): string => {
      return [
        "import { useState } from 'react';",
        "import Commands from '@/components/todo-commands.reactive';",
        ...(tag === 'TextInput' ? ["import { TextInput } from '@/ui';"] : []),
        'export default function Editor() {',
        "  const [draft, setDraft] = useState('');",
        `  ${declarations}`,
        `  return <section><Commands projectId="p" id="fixed" /><${tag} ${inputProps} /></section>;`,
        '}',
      ].join('\n');
    };
    const local = 'const label = draft;';
    const app = await application({
      'components/global-value.reactive.tsx': editor('const label = origin;'),
      'components/global-widget.reactive.tsx': editor(local, 'GlobalWidget'),
      'components/later-local.reactive.tsx': editor('const label = later; const later = draft;'),
      'components/ready-local.reactive.tsx': editor(local),
      'globals.d.ts': "declare const GlobalWidget: typeof import('@/ui').TextInput;",
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const inputs = {
      'global-value': `<TextInput ${inputProps} />`,
      'global-widget': `<GlobalWidget ${inputProps} />`,
      'later-local': `<TextInput ${inputProps} />`,
      'ready-local': `<TextInput ${inputProps} />`,
    };

    // No such read runs an effect, nor renders otherwise for the slot's place beside its owner.
    for (const [name, input] of Object.entries(inputs)) {
      const client = output(compiled, app, `components/${name}.client.tsx`);

      expect(output(compiled, app, `components/${name}.view.tsx`)).toContain(
        '<section>{part.slots["s0"]}<Client /></section>',
      );
      expect(client).toContain(`return ${input};`);
      expect(client).not.toContain('slotOf');
    }
  });

  it('keeps fixed slots under the hook owner when a focus hook can run a layout effect', async () => {
    const fixed = '<FocusTarget />';
    const editor =
      '<input aria-label="Draft" value={draft} onChange={e => setDraft(e.currentTarget.value)}';
    const input = (ref: string) => `${editor} ref={${ref}} />`;
    const cases = [
      {
        name: 'after',
        declaration: '  const ref = useInitialFocus();',
        children: input('ref') + fixed,
      },
      { name: 'before', declaration: '', children: fixed + input('useInitialFocus()') },
      { name: 'inline', declaration: '', children: input('useInitialFocus()') + fixed },
    ];
    const files = Object.fromEntries(
      cases.map(({ name, declaration, children }) => {
        return [
          `components/focus-${name}.reactive.tsx`,
          [
            "import { useState } from 'react';",
            "import { useInitialFocus } from '@/controls/initial-focus';",
            "import FocusTarget from '@/components/focus-target.reactive';",
            'export default function Editor() {',
            "  const [draft, setDraft] = useState('');",
            declaration,
            `  return <section>${children}</section>;`,
            '}',
          ].join('\n'),
        ];
      }),
    );
    const app = await application({
      ...files,
      'components/focus-target.reactive.tsx':
        'export default function FocusTarget() { return <input aria-label="Search" autoFocus />; }',
      'controls/initial-focus.ts': [
        "'use client';",
        "import { useLayoutEffect, useRef } from 'react';",
        'export function useInitialFocus() {',
        '  const ref = useRef<HTMLInputElement>(null);',
        '  useLayoutEffect(() => { ref.current?.focus(); }, []);',
        '  return ref;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const { name, children } of cases) {
      const base = `components/focus-${name}`;
      const client = output(compiled, app, `${base}.client.tsx`);

      expect(client).toContain(
        `<section>${children.replace(fixed, '{slotOf(part, "s0")}')}</section>`,
      );
      expect(compiled.outputs.has(path.join(app.out, `${base}.view.tsx`))).toBe(false);
    }
  });
});
