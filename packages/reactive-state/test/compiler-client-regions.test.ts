import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { compileComponent } from '../src/compiler/compile.ts';
import * as dependencies from '../src/compiler/component-dependencies.ts';
import { HookModules } from '../src/compiler/hooks.ts';
import { writeOutputs } from '../src/compiler/index.ts';
import { Modules } from '../src/compiler/modules.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';
import { application, output, typeCheck, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const first = '<span onClick={toggle}>{label}</span>';
const also = '<strong>{label}</strong>';
const last = '<button onClick={() => setPinned(!pinned)}>{pinned ? "Unpin" : "Pin"}</button>';
const source = [
  "import { useState } from 'react';",
  'export default function Panel() {',
  '  const [open, setOpen] = useState(false);',
  '  const [pinned, setPinned] = useState(false);',
  '  const label = open ? "Close" : "Open";',
  '  const toggle = () => setOpen(!open);',
  `  return <section><div>${first}   ${also}</div><p>Divider</p>${last}</section>;`,
  '}',
].join('\n');
const spacers = '<span />'.repeat(28);
const wide = variant(source, '<p>Divider</p>', spacers);
const fixed = '<Commands projectId="p" id="fixed" />';
const buttonCounter = '<button onClick={() => sa(a + 1)}>{a}</button>';
const secondButtonCounter = '<button onClick={() => sb(b + 1)}>{b}</button>';
const spanCounter = '<span onClick={() => sb(b + 1)}>{b}</span>';

function panelWithCommands(children: string): string {
  return [
    "import { useState } from 'react';",
    "import Commands from '@/components/todo-commands.reactive';",
    'export default function Panel() {',
    '  const [a, sa] = useState(0);',
    '  const [b, sb] = useState(0);',
    `  return <section>${children}</section>;`,
    '}',
  ].join('\n');
}

const dynamic = '<Commands projectId="p" id={a ? "first" : "second"} />';

const countHook = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  'export function useCount(seed: number) {',
  '  const [value, setValue] = useReactiveState(seed);',
  '  return [value, setValue] as const;',
  '}',
].join('\n');

function reactivePanel(children: string, initial: string): string {
  const panel = variant(
    panelWithCommands(children),
    '[a, sa] = useState(0)',
    `[a, sa] = useReactiveState(${initial})`,
  );
  return `import { useReactiveState } from '@arkorlab/reactive-state';\n${panel}`;
}

function seededPanel(type: 'number' | 'string' | 'boolean'): string {
  const button =
    type === 'boolean'
      ? '<button onClick={() => sa(!a)}>{a ? "On" : "Off"}</button>'
      : buttonCounter;
  return variant(
    reactivePanel(fixed + button + spanCounter, 'seed'),
    'Panel()',
    `Panel({ seed }: { seed: ${type} })`,
  );
}

/** Each function component of `client`, in the order written, the first with the imports above it. */
function unitsOf(client: string): readonly string[] {
  const [imports = '', root = '', ...rest] = client.split(/^(?=(?:export default )?function )/mu);
  return [imports + root, ...rest];
}

function hookOwners(client: string) {
  return client
    .split(/function ClientRegion(?:\$\d+)?\(/u)
    .map((part) => [...part.matchAll(/const \[(\w+),/gu)].map((match) => match[1]));
}

describe('dependency-selected client regions', () => {
  const { apps, compile } = compilerApplications();

  it('builds a single dependency graph only when a boundary needs it', async () => {
    const app = await application({
      'panel.reactive.tsx': variant(source, '<section>', '<section><h1>Summary</h1>'),
    });
    apps.push(app);
    using api = openTypeScript();
    using modules = new Modules(api, app.src);
    const context = {
      authority: true,
      database: undefined,
      hooks: new HookModules(modules),
      modules,
      reactJsx: true,
    };
    using build = vi.spyOn(dependencies, 'ComponentDependencies');
    const workspace = compileComponent(
      path.join(app.src, 'components/project-workspace.reactive.tsx'),
      context,
    );

    expect(workspace.sides.sites.length).toBeGreaterThan(0);
    expect(build).not.toHaveBeenCalled();

    const panel = compileComponent(path.join(app.src, 'panel.reactive.tsx'), context);

    expect(panel.subtree).toMatchObject({ kind: 'siblings', input: 'none' });
    expect(panel.regions).toHaveLength(2);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('moves exclusive state and its closure with their consumers regardless of host spelling', async () => {
    const aliases = variant(source, 'const toggle =', 'const caption = label;\n  const toggle =');
    const handler = variant(
      aliases,
      '  return <section>',
      '  const click = toggle;\n  return <section>',
    );
    const action = variant(handler, first, '<i onClick={click}>{caption}</i>');
    const app = await application({
      'panel.reactive.tsx': source,
      'collision.reactive.tsx': variant(
        source,
        'setPinned(!pinned)',
        'setPinned(ClientRegion => !ClientRegion)',
      ),
      'summary.reactive.tsx': variant(
        variant(action, also, '<em>{caption}</em>'),
        '<div>',
        '<div className="summary">',
      ),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    for (const id of ['panel', 'summary', 'collision']) {
      const client = output(built, app, `${id}.client.tsx`);
      const [owner, ...regions] = client.split(/function ClientRegion(?:\$\d+)?\(/u);

      const name = id === 'collision' ? 'ClientRegion$2' : 'ClientRegion';

      expect(owner).toContain(`<${name} /></div>`);
      expect(owner).not.toContain('useState(false)');
      expect(regions).toHaveLength(2);

      const child = regions[0] ?? '';

      expect({
        handler: child.includes('const toggle = () => setOpen(!open)'),
        space: child.includes(id === 'summary' ? '</i>   <em>' : '</span>   <strong>'),
      }).toStrictEqual({ handler: true, space: true });
      expect(regions[1]).toContain(
        id === 'collision' ? 'setPinned(ClientRegion => !ClientRegion)' : 'setPinned(!pinned)',
      );
      expect(client).not.toContain('export function ClientRegion');
    }

    writeOutputs(built.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('chooses the same owners when comments and indentation are added between two uses', async () => {
    const code = [
      "import { useState } from 'react';",
      'export default function Panel() {',
      '  const [a, sa] = useState(0);',
      '  const [b, sb] = useState(0);',
      '  const [c, sc] = useState(0);',
      '  return <section><span onClick={() => sa(a + 1)}>{a}</span><i onClick={() => sb(b + 1)}>{b}</i><b>{a}</b><em onClick={() => sc(c + 1)}><span>{c}</span><strong>{c}</strong></em></section>;',
      '}',
    ].join('\n');
    const trivia = '\n   {/* between */}\n  '.repeat(8);
    const app = await application({
      'plain.reactive.tsx': code,
      'comments.reactive.tsx': variant(code, '</span><i', `</span>${trivia}<i`),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const plain = output(built, app, 'plain.client.tsx');
    const comments = output(built, app, 'comments.client.tsx');

    // `b`'s run stands inside `a`'s, a unit below it.
    expect(hookOwners(plain)).toStrictEqual([[], ['a'], ['b'], ['c']]);
    expect(hookOwners(comments)).toStrictEqual(hookOwners(plain));
  });

  it('keeps display-only hooks outside the region of the reachable update', async () => {
    const app = await application({
      'counter.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Counter() {',
        '  const [a, sa] = useState(0);',
        '  const [b, sb] = useState(1);',
        '  const [c, sc] = useState(2);',
        '  return <section><button onClick={() => sa(a + 1)}>{a}</button><em>{b}</em><strong><i>{c}</i><i>{c}</i></strong></section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const client = output(built, app, 'counter.client.tsx');
    const [parent, counter] = client.split('function ClientRegion(', 2);

    expect(hookOwners(client)).toStrictEqual([['b', 'c'], ['a']]);
    expect(parent).toContain('<ClientRegion /><em>{b}</em>');
    expect(counter).toContain('return <button onClick={() => sa(a + 1)}>{a}</button>;');
  });

  it('keeps local values together when their setters cannot be reached from the rendered controls', async () => {
    const app = await application({
      'display.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Display() {',
        '  const [left, setLeft] = useState(1);',
        '  const [right, setRight] = useState(2);',
        '  const unused = () => setRight(3);',
        '  return <section><span>{left}</span><strong>{right}</strong></section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);
    expect(output(built, app, 'display.client.tsx')).not.toContain('function ClientRegion(');
  });

  it('keeps independent controls apart across a wide run of static siblings', async () => {
    const app = await application({ 'budget.reactive.tsx': wide });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const [parent, ...regions] = output(built, app, 'budget.client.tsx').split(
      /function ClientRegion(?:\$\d+)?\(/u,
    );

    expect(parent).toContain(spacers);
    expect(parent).not.toContain('useState(false)');
    expect(regions).toHaveLength(2);
    expect(regions[0]).toContain('const toggle = () => setOpen(!open)');
    expect(regions[0]).toContain(also);
    expect(regions[1]).toContain(last);
  });

  it('moves both controls into private regions when the view places all fixed slots', async () => {
    const markup = '{part.slots["s0"]}';
    const cases = [
      {
        name: 'edges',
        children: fixed + buttonCounter + spanCounter + fixed,
        view: `${markup}<Client />{part.slots["s1"]}`,
      },
      {
        name: 'before',
        children: `<><>${fixed}</></><div>${buttonCounter}${spanCounter}</div>`,
        view: `<><>${markup}</></><Client />`,
      },
      {
        name: 'wide-after',
        children: `<div>${buttonCounter}${spacers}${spanCounter}</div><>${fixed}</>`,
        view: `<Client /><>${markup}</>`,
      },
      {
        name: 'buttons-before',
        children: `${buttonCounter}\n  {/* between buttons */}\n  ${secondButtonCounter}<>${fixed}</>`,
        view: `<Client />{''}<>${markup}</>`,
      },
      {
        name: 'buttons-after',
        children: `<><>${fixed}</></>${buttonCounter}${secondButtonCounter}`,
        view: `<><>${markup}</></><Client />{''}`,
      },
    ];
    const app = await application(
      Object.fromEntries(
        cases.map(({ name, children }) => [`${name}.reactive.tsx`, panelWithCommands(children)]),
      ),
    );
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    for (const { name, view } of cases) {
      const client = output(built, app, `${name}.client.tsx`);

      expect(output(built, app, `${name}.view.tsx`)).toContain(`<section>${view}</section>`);
      expect(hookOwners(client)).toStrictEqual([[], ['a'], ['b']]);
      expect(client).not.toMatch(/slotOf|ClientPartProps|export function ClientRegion/u);
    }

    expect(output(built, app, 'buttons-before.client.tsx')).toContain('{/* between buttons */}');

    writeOutputs(built.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('places the fragment-wrapped slot between independent owners, and before one client where a split cannot be proved', async () => {
    const slot = `<>${fixed}</>`;
    const shared = variant(secondButtonCounter, '{b}', '{a + b}');
    const form = '<input value={b} onChange={() => sb(b + 1)} />';
    const label = '{b}';
    const large = variant(secondButtonCounter, label, '<span />'.repeat(256) + label);
    const app = await application({
      'shared.reactive.tsx': panelWithCommands(slot + buttonCounter + shared),
      'inside.reactive.tsx': panelWithCommands(buttonCounter + slot + secondButtonCounter),
      'form.reactive.tsx': panelWithCommands(slot + buttonCounter + form),
      'large.reactive.tsx': panelWithCommands(slot + buttonCounter + large),
      'space.reactive.tsx': panelWithCommands(`${slot}${buttonCounter} ${secondButtonCounter}`),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    expect(output(built, app, 'inside.view.tsx')).toContain(
      '<section><FirstControl /><>{part.slots["s0"]}</><SecondControl /></section>',
    );
    expect(output(built, app, 'inside.client.tsx')).not.toContain('slotOf');

    // The view places the slot before the client, padded to keep its place, and the client splits
    // the controls where neither reads the other's state.
    const owners = { form: [['a'], ['b']], large: [[], ['a'], ['b']], shared: [['a', 'b']] };
    for (const [id, states] of Object.entries(owners)) {
      expect(output(built, app, `${id}.view.tsx`)).toContain(
        `<section><>{part.slots["s0"]}</><Client />{''}</section>`,
      );
      expect(output(built, app, `${id}.client.tsx`)).not.toContain('slotOf');
      expect(hookOwners(output(built, app, `${id}.client.tsx`))).toStrictEqual(states);
    }

    expect(output(built, app, 'space.view.tsx')).toContain(
      `<section><>{part.slots["s0"]}</><Client />{''}{''}</section>`,
    );
  });

  it('preserves sibling positions for up to four independent owners, keeping a larger client whole', async () => {
    const files: Record<string, string> = {};
    for (const extra of [['c'], ['c', 'd'], ['c', 'd', 'e']]) {
      const buttons = extra.map(
        (name) => `<button onClick={() => s${name}(${name} + 1)}>{${name}}</button>`,
      );
      const states = extra.map((name) => `  const [${name}, s${name}] = useState(0);`);
      const jsx = `<>${fixed}</>${buttonCounter}${spanCounter}${buttons.join('')}`;
      files[`controls-${String(2 + extra.length)}.reactive.tsx`] = variant(
        panelWithCommands(jsx),
        '  return <section>',
        [...states, '  return <section>'].join('\n'),
      );
    }
    const app = await application(files);
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    for (const names of [
      ['a', 'b', 'c'],
      ['a', 'b', 'c', 'd'],
    ]) {
      const id = `controls-${String(names.length)}`;
      const positions = "{''}".repeat(names.length - 1);

      expect(output(built, app, `${id}.view.tsx`)).toContain(
        `<section><>{part.slots["s0"]}</><Client />${positions}</section>`,
      );
      expect(hookOwners(output(built, app, `${id}.client.tsx`))).toStrictEqual([
        [],
        ...names.map((name) => [name]),
      ]);
    }

    expect(built.outputs.has(path.join(app.out, 'controls-5.view.tsx'))).toBe(false);
    expect(output(built, app, 'controls-5.client.tsx')).toContain('slotOf(part, "s0")');
  });

  it('keeps the authority subscription and direct site beside an independent local control', async () => {
    const app = await application({
      'evaluated.reactive.tsx': seededPanel('number'),
      'text.reactive.tsx': seededPanel('string'),
      'flag.reactive.tsx': seededPanel('boolean'),
      'site.reactive.tsx': reactivePanel(dynamic + buttonCounter + spanCounter, '0'),
      'two-sites.reactive.tsx': reactivePanel(dynamic + dynamic + buttonCounter + spanCounter, '0'),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    for (const id of ['evaluated', 'text', 'flag', 'site', 'two-sites']) {
      const client = output(built, app, `${id}.client.tsx`);
      const [owner, child] = client.split('function ClientRegion(', 2);

      expect(hookOwners(client)).toStrictEqual([['a'], ['b']]);
      expect([owner, child]).toStrictEqual([
        expect.stringContaining('useReactiveState(localOf<States["a"]>(part, "a"))'),
        expect.stringContaining(spanCounter),
      ]);
    }
    for (const id of ['evaluated', 'text', 'flag']) {
      expect(output(built, app, `${id}.view.tsx`)).toContain(
        '{part.slots["s0"]}<Client states={part.states} />',
      );
    }

    // The synthetic hook and the following native state have the same source position.
    for (const [id, sites] of [
      ['site', '{sites.of("d0", { a })}'],
      ['two-sites', '{sites.of("d0", { a })}{sites.of("d1", { a })}'],
    ] as const) {
      const client = output(built, app, `${id}.client.tsx`);
      const [siteOwner] = client.split('function ClientRegion(', 2);

      expect(client.match(/useSites\(part\)/gu)).toHaveLength(1);
      expect(siteOwner).toContain('const sites = useSites(part);');
      expect(siteOwner).toContain(sites);
    }

    writeOutputs(built.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps the site registrations with what they send in their parent, and other hook calls apart', async () => {
    const hookSite = variant(dynamic, 'id={a ?', 'id={left ?');
    const secondSite = '<Commands projectId={a ? "p" : "q"} id={c ? "left" : "right"} />';
    const otherCounter = '<button onClick={() => sc(c + 1)}>{c}</button>';
    const hookControls = [
      '<button onClick={() => sl(left + 1)}>{left}</button>',
      '<button onClick={() => sr(right + 1)}>{right}</button>',
    ].join('');
    const combined = [
      "import { useState } from 'react';",
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      "import { useCount } from '@/use-count';",
      "import Commands from '@/components/todo-commands.reactive';",
      'export default function Panel() {',
      '  const [a, sa] = useReactiveState(0);',
      '  const [left, sl] = useCount(1);',
      '  const [c, sc] = useReactiveState(2);',
      '  const [right, sr] = useCount(3);',
      '  const [b, sb] = useState(0);',
      `  return <section>${hookSite}${buttonCounter}${hookControls}${spanCounter}${secondSite}${otherCounter}</section>;`,
      '}',
    ].join('\n');
    const seeded = [
      "import { useState } from 'react';",
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      'export default function Panel({ first, second }: { first: string; second: boolean }) {',
      '  const [a, sa] = useReactiveState(first);',
      '  const [c, sc] = useReactiveState(second);',
      '  const [b, sb] = useState(0);',
      '  return <section><button onClick={() => sa(a + "!")}>{a}</button>',
      spanCounter,
      '<button onClick={() => sc(!c)}>{c ? "On" : "Off"}</button></section>;',
      '}',
    ].join('\n');
    const app = await application({
      'use-count.ts': countHook,
      'combined.reactive.tsx': combined,
      'captured-hook.reactive.tsx': variant(combined, 'sb(b + 1)', 'sb(b + right)'),
      'captured-second.reactive.tsx': variant(combined, 'sb(b + 1)', 'sb(b + c)'),
      'seeds.reactive.tsx': seeded,
      'optional-second.reactive.tsx': variant(seeded, 'second: boolean', 'second?: boolean'),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const client = output(built, app, 'combined.client.tsx');
    const [parent, hook, child] = unitsOf(client);
    const sited = ['a', 'left', 'c'];

    // The states the sites send stay with them; the second hook's call, which no site sends, and
    // the local counter are units of their own.
    expect(hookOwners(client)).toStrictEqual([sited, ['right'], ['b']]);

    for (const call of [
      'useCount(localOf<States["useCount#0.value"]>(part, "useCount#0.value"))',
      'sites.of("d0", { "useCount#0.value": left })',
      'sites.of("d1", { a, c })',
    ]) {
      expect(parent).toContain(call);
    }

    expect(hook).toContain(
      'useCount(localOf<States["useCount#1.value"]>(part, "useCount#1.value"))',
    );
    expect({
      siteHooks: client.match(/useSites\(part\)/gu),
      control: child?.includes(spanCounter),
    }).toStrictEqual({ siteHooks: ['useSites(part)'], control: true });

    const owners = {
      'captured-hook': [[...sited, 'right', 'b']],
      'captured-second': [sited, ['right'], ['b']],
      'optional-second': [[], ['a'], ['b'], ['c']],
      seeds: [[], ['a'], ['b'], ['c']],
    };
    for (const [name, states] of Object.entries(owners)) {
      expect(hookOwners(output(built, app, `${name}.client.tsx`))).toStrictEqual(states);
    }

    writeOutputs(built.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps hooks with other render behavior in their original owner', async () => {
    const panel = [
      "import { useState } from 'react';",
      "import { useCount } from '@/use-default';",
      'export default function Panel() {',
      '  const [a, sa] = useCount(0);',
      '  const [b, sb] = useState(0);',
      `  return <section>${buttonCounter}${spanCounter}</section>;`,
      '}',
    ].join('\n');
    const app = await application({
      'use-default.ts': variant(countHook, 'seed: number', 'seed: number, label = document.title'),
      'use-reversed.ts': variant(countHook, 'return [value, setValue]', 'return [setValue, value]'),
      'use-observed.ts': [
        "import { useLayoutEffect } from 'react';",
        variant(
          countHook,
          '  return [value',
          '  const effect = useLayoutEffect(() => { document.title += "!"; });\n  return [value',
        ),
      ].join('\n'),
      'use-wrapper.ts': variant(
        countHook,
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        [
          "import { useCount as useObserved } from '@/use-observed';",
          'function useReactiveState(seed: number) {',
          '  const [value, setValue] = useObserved(seed);',
          '  return [value, setValue] as const;',
          '}',
        ].join('\n'),
      ),
      'with-default.reactive.tsx': panel,
      'wrapped.reactive.tsx': variant(panel, 'use-default', 'use-wrapper'),
      'reversed.reactive.tsx': variant(
        variant(panel, 'use-default', 'use-reversed'),
        '[a, sa]',
        '[sa, a]',
      ),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    for (const name of ['with-default', 'reversed', 'wrapped']) {
      expect(output(built, app, `${name}.client.tsx`)).not.toContain('function ClientRegion(');
    }
  });

  it('keeps a local update with its parent across an input, a site or a guard, and apart of a value it reads', async () => {
    const reactive = reactivePanel(dynamic + buttonCounter + spanCounter, '0');
    const anchored = variant(
      seededPanel('number'),
      '  return <section>',
      '  const [open, setOpen] = useReactiveState(false);\n  return <section>',
    );
    const cases = {
      captured: variant(reactive, 'sb(b + 1)', 'sb(b + a)'),
      shared: variant(reactive, 'sa(a + 1)', 'sa(a + b)'),
      interleaved: variant(
        reactive,
        dynamic + buttonCounter + spanCounter,
        ['<span onClick={() => sb(b + 1)} />', dynamic, buttonCounter, '<i>{b}</i>'].join(''),
      ),
      conditional: variant(reactive, spanCounter, `{a > 0 && ${spanCounter}}`),
      keyed: variant(reactive, spanCounter, ['<div key={a}>', spanCounter, '</div>'].join('')),
      guardedSite: variant(reactive, dynamic, `{a !== 0 && ${dynamic}}`),
      listSite: variant(
        variant(
          reactive,
          '[a, sa] = useReactiveState(0)',
          '[items, setItems] = useReactiveState([{ id: "first" }])',
        ),
        dynamic + buttonCounter,
        '{items.map(item => <Commands key={item.id} projectId="p" id={item.id} />)}<button onClick={() => setItems([{ id: "next" }])}>Next</button>',
      ),
    };
    const app = await application({
      ...Object.fromEntries(
        Object.entries(cases).map(([name, code]) => [`${name}.reactive.tsx`, code]),
      ),
      'inside.reactive.tsx': panelWithCommands(buttonCounter + fixed + spanCounter),
      'optional.reactive.tsx': variant(seededPanel('boolean'), 'seed: boolean', 'seed?: boolean'),
      'captured-text.reactive.tsx': variant(seededPanel('string'), 'sb(b + 1)', 'sb(a ? b : 0)'),
      'anchored.reactive.tsx': variant(
        anchored,
        buttonCounter,
        '<button onClick={() => setOpen(!open)}>{open ? a : 0}</button>',
      ),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const inside = output(built, app, 'inside.client.tsx');
    const withAnchoredLocal = output(built, app, 'anchored.client.tsx');

    expect(withAnchoredLocal).toContain('const [open, setOpen] = useNativeLocalState(false);');
    expect(withAnchoredLocal).not.toContain('function ClientRegion(');
    expect(output(built, app, 'inside.view.tsx')).toContain(
      '<section><FirstControl />{part.slots["s0"]}<SecondControl /></section>',
    );
    expect(inside).not.toContain('slotOf');

    for (const id of ['optional', 'captured-text']) {
      expect(output(built, app, `${id}.client.tsx`)).not.toContain('function ClientRegion(');
    }

    // Of the sites, the counter stays where a site, a guard or a shared read holds it; of a value
    // it reads, or a key around it, it is a unit of its own, handed the value.
    const apart = new Set(['captured', 'keyed']);
    for (const name of Object.keys(cases)) {
      const client = output(built, app, `${name}.client.tsx`);
      const seeded = name === 'listSite' ? 'items' : 'a';

      expect(client).toContain('useSites(part)');
      expect(hookOwners(client)).toStrictEqual(
        apart.has(name) ? [[seeded], ['b']] : [[seeded, 'b']],
      );
    }
  });

  it('moves an adjacent display and update together beside a scalar authority seed', async () => {
    const display = '<span>{b}</span>';
    const increment = '<button onClick={() => sb(b + 1)}>Add</button>';
    const pair = [display, '{/* between controls */}', increment].join('\n    ');
    const adjacent = variant(variant(seededPanel('number'), fixed, ''), spanCounter, pair);
    const twoStates = variant(
      adjacent,
      '  const [b, sb]',
      '  const [c, sc] = useReactiveState(seed);\n  const [b, sb]',
    );
    const kept = {
      captured: variant(adjacent, 'sb(b + 1)', 'sb(b + a)'),
      elsewhere: variant(adjacent, buttonCounter, [display, buttonCounter].join('')),
      separator: variant(adjacent, pair, `${display}<i />${increment}`),
      text: variant(adjacent, pair, `${display} total ${increment}`),
      space: variant(adjacent, pair, `${display} ${increment}`),
      directive: variant(adjacent, 'between controls', 'istanbul ignore next'),
      fixed: variant(adjacent, pair, pair + fixed),
      site: reactivePanel(buttonCounter + pair + dynamic, '0'),
      hook: [
        "import { useCount } from '@/use-count';",
        variant(adjacent, 'useReactiveState(seed)', 'useCount(seed)'),
      ].join('\n'),
    };
    const app = await application({
      ...Object.fromEntries(Object.entries(kept).map(([id, code]) => [`${id}.reactive.tsx`, code])),
      'adjacent.reactive.tsx': adjacent,
      'two-states.reactive.tsx': variant(
        twoStates,
        buttonCounter,
        [buttonCounter, '<button onClick={() => sc(c + 1)}>{c}</button>'].join(''),
      ),
      'use-count.ts': countHook,
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    // Each state in a unit of its own, below a root of none where the seed's unit is handed the
    // states map; beside a fixed slot, a site or a tool's directive, today's parent of both.
    const seeded = [[], ['a'], ['b']];
    const owners = {
      captured: seeded,
      directive: [['a', 'b']],
      elsewhere: [['b'], ['a']],
      fixed: [['a', 'b']],
      hook: seeded,
      separator: seeded,
      site: [['a', 'b']],
      space: seeded,
      text: seeded,
    };
    for (const [id, states] of Object.entries(owners)) {
      expect(hookOwners(output(built, app, `${id}.client.tsx`))).toStrictEqual(states);
    }

    expect(hookOwners(output(built, app, 'two-states.client.tsx'))).toStrictEqual([
      [],
      ['a'],
      ['c'],
      ['b'],
    ]);

    const client = output(built, app, 'adjacent.client.tsx');
    const [, owner, child] = unitsOf(client);

    expect(hookOwners(client)).toStrictEqual(seeded);
    expect(owner).toContain('useReactiveState(localOf<States["a"]>(part, "a"))');
    expect(child).toContain(`<>${pair}</>`);

    writeOutputs(built.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('groups interleaved controls and their displays across the sibling range budget', async () => {
    const firstButton = '<button onClick={() => sa(a + 1)}>A</button>';
    const displays = '<span>{a}</span><span>{b}</span>';
    const groups = {
      interleaved: [firstButton, '<button onClick={() => sb(b + 1)}>B</button>', displays].join(''),
      passive: [firstButton, '<em><i>{b}</i></em>', displays].join(''),
    };
    const independent = '<button onClick={() => sc(c + 1)}>{c}</button>';
    const code = [
      "import { useState } from 'react';",
      'export default function Panel() {',
      '  const [a, sa] = useState(0);',
      '  const [b, sb] = useState(1);',
      '  const [c, sc] = useState(2);',
      `  return <section>${groups.interleaved}${spacers}${independent}</section>;`,
      '}',
    ].join('\n');
    const app = await application({
      'interleaved.reactive.tsx': code,
      'passive.reactive.tsx': variant(code, groups.interleaved, groups.passive),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    for (const [name, group] of Object.entries(groups)) {
      const client = output(built, app, `${name}.client.tsx`);
      const [parent, pair, counter] = client.split(/function ClientRegion(?:\$\d+)?\(/u, 3);

      expect(hookOwners(client)).toStrictEqual([[], ['a', 'b'], ['c']]);
      expect(parent).toContain(spacers);
      expect(pair).toContain(group);
      expect(counter).toContain(independent);
    }
  });

  it('keeps a hundred linked controls together and the independent control separate', async () => {
    const size = 100;
    const states = Array.from(
      { length: size },
      (_, i) => `  const [v${i}, s${i}] = useState(${i});`,
    );
    // Each button updates its own state and displays its successor's. The last displays its own.
    const linked = Array.from({ length: size }, (_, i) => {
      const next = Math.min(i + 1, size - 1);
      return `<button onClick={() => s${i}(v${i} + 1)}>{v${next}}</button>`;
    }).join('');
    const separate = '<button onClick={() => setN(n + 1)}>{n}</button>';
    const app = await application({
      'chain.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Chain() {',
        ...states,
        '  const [n, setN] = useState(0);',
        `  return <section>${linked}${separate}</section>;`,
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const client = output(built, app, 'chain.client.tsx');
    const owners = client.split(/function ClientRegion(?:\$\d+)?\(/u);
    const counts = owners.map((owner) => [...owner.matchAll(/ = useState\(/gu)].length);

    expect(counts).toStrictEqual([0, size, 1]);
    expect(owners[1]).toContain(linked);
    expect(owners[2]).toContain(separate);
  });

  it('keeps host attribute reads with their owner when many passive hooks share two inputs', async () => {
    const names = Array.from({ length: 100 }, (_, i) => `v${i}`);
    const states = names.map((name, i) => `  const [${name}, s${i}] = useState(0);`);
    const button = '<button onClick={() => sa(a + 1)}>{a}</button>';
    const wrapper = '<aside data-value={b}><button onClick={() => sb(b + 1)}>{b}</button></aside>';
    const app = await application({
      'attributes.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Panel() {',
        ...states,
        '  const [a, sa] = useState(0);',
        '  const [b, sb] = useState(1);',
        `  const total = ${names.join(' + ')};`,
        ['  return <section><div data-total={total}>', button, '</div>'].join(''),
        spacers,
        '<span>{total}</span>',
        wrapper,
        '  </section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const client = output(built, app, 'attributes.client.tsx');
    const owners = client.split(/function ClientRegion(?:\$\d+)?\(/u);

    expect(hookOwners(client)).toStrictEqual([names, ['a'], ['b']]);
    expect(owners[0]).toContain('<div data-total={total}><ClientRegion /></div>');
    expect(owners[0]).toContain('<span>{total}</span>');
    expect(owners[1]).toContain(button);
    expect(owners[2]).toContain(wrapper);
  });

  it.for(['a', 'b'] as const)(
    'keeps the interior read of %s when two display-only hooks share their outermost uses',
    async (value) => {
      const display = '<span>{a + b}</span>';
      const button = `<button onClick={() => sc(c + 1)}>{c + ${value}}</button>`;
      const group = `${display}${button}${display}`;
      const independent = '<button onClick={() => sd(d + 1)}>{d}</button>';
      const app = await application({
        'panel.reactive.tsx': [
          "import { useState } from 'react';",
          'export default function Panel() {',
          '  const [a, sa] = useState(1);',
          '  const [b, sb] = useState(2);',
          '  const [c, sc] = useState(3);',
          '  const [d, sd] = useState(4);',
          `  return <section>${group}${spacers}${independent}</section>;`,
          '}',
        ].join('\n'),
      });
      apps.push(app);
      const built = compile(app);

      expect(built.refusals).toStrictEqual([]);

      const client = output(built, app, 'panel.client.tsx');
      const [parent, shared, counter] = client.split(/function ClientRegion(?:\$\d+)?\(/u, 3);

      expect(hookOwners(client)).toStrictEqual([[], ['a', 'b', 'c'], ['d']]);
      expect(parent).toContain(spacers);
      expect(shared).toContain(group);
      expect(counter).toContain(independent);
    },
  );

  it('keeps static edges outside the selected scalar units in both searches', async () => {
    const marker = '<i><em>Static</em></i>';
    const separator = " label  {/* comment */}{' '}";
    const button = '<button onClick={() => sa(a + 1)} />';
    const counter = '<button onClick={() => sb(b + 1)}>{b}</button>';
    const value = '{a}';
    const cases = [
      { owned: `${value}${separator}${button}`, before: marker + separator, after: '' },
      { owned: `${button}${separator}${value}`, before: '', after: separator + marker },
    ].flatMap((item, index) => {
      return ['<span />', spacers].map((gap) => {
        const id = `case-${index}-${gap.length}`;
        return { ...item, gap, id };
      });
    });
    const app = await application(
      Object.fromEntries(
        cases.map(({ id, before, owned, after, gap }) => {
          const fixture = [
            "import { useState } from 'react';",
            'export default function Panel() {',
            '  const [a, sa] = useState(0);',
            '  const [b, sb] = useState(1);',
            `  return <section>${before}${owned}${after}${gap}${counter}</section>;`,
            '}',
          ].join('\n');
          return [`${id}.reactive.tsx`, fixture];
        }),
      ),
    );
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    // The view keeps the section; the root, the static elements and text at the edges, in place;
    // each scalar's unit is a private one, of its own run alone.
    for (const { id, before, owned, after, gap } of cases) {
      const client = output(built, app, `${id}.client.tsx`);
      const [root, left, right] = unitsOf(client);

      expect(hookOwners(client)).toStrictEqual([[], ['a'], ['b']]);
      expect(output(built, app, `${id}.view.tsx`)).toContain('<section><Client /></section>');
      expect(root).toContain(
        `return <>${before}<ClientRegion />${after}${gap}<ClientRegion$2 /></>;`,
      );
      expect(left).toContain(`return <>${owned}</>;`);
      expect(right).toContain(counter);
    }
  });

  it('preserves the chosen owners for an uncovered scalar and keeps a useId sibling in place', async () => {
    const local = [
      "import { useState } from 'react';",
      'export default function Panel() {',
      '  const [a, sa] = useState(0);',
      '  const [b, sb] = useState(1);',
      '  return <section>{a}<button onClick={() => sa(a + 1)} /><span /><button onClick={() => sb(b + 1)}>{b}</button></section>;',
      '}',
    ].join('\n');
    const id = variant(
      variant(local, 'import { useState }', 'import { useId, useState }'),
      'return <section>{a}',
      'const id = useId();\n  return <section><i />{a}',
    );
    const app = await application({
      'uncovered.reactive.tsx': local,
      'id.reactive.tsx': variant(id, '</section>', '<span id={id} /></section>'),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);
    expect(hookOwners(output(built, app, 'uncovered.client.tsx'))).toStrictEqual([
      [],
      ['a'],
      ['b'],
    ]);
    expect(hookOwners(output(built, app, 'id.client.tsx'))).toStrictEqual([['a', 'b']]);
  });

  it('keeps shared state in one unit and blocks opaque render or DOM effects', async () => {
    const mixed = variant(
      source,
      '</section>',
      '<small>{open ? "show" : "hide"}</small></section>',
    );
    const shared = variant(wide, 'const toggle =', 'const caption = label;\n  const toggle =');
    const app = await application({
      'mixed.reactive.tsx': mixed,
      'shared.reactive.tsx': variant(shared, '</section>', '<small>{caption}</small></section>'),
      'over-limit.reactive.tsx': variant(wide, spacers, '<span />'.repeat(257)),
      'late-opaque.reactive.tsx': variant(
        wide,
        spacers,
        `<aside>${spacers}</aside><small>{Date.now()}</small>`,
      ),
      'use-observed.ts': [
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import { useLayoutEffect } from 'react';",
        'export function useObserved(seed: number) {',
        '  const [value, setValue] = useReactiveState(0);',
        '  const effect = useLayoutEffect(() => { document.title += "!"; });',
        '  return [value, setValue] as const;',
        '}',
      ].join('\n'),
      'observed.reactive.tsx': [
        "import { useObserved } from '@/use-observed';",
        "import { useState } from 'react';",
        'export default function Reader() {',
        '  const [a, sa] = useObserved(0);',
        '  const [b, sb] = useState(0);',
        '  return <section><span onClick={() => sa(a + 1)}>{a}</span><i onClick={() => sb(b + 1)}>{b}</i></section>;',
        '}',
      ].join('\n'),
      'field.reactive.tsx': variant(source, also, '<input value={label} readOnly />'),
      'opaque.reactive.tsx': variant(source, also, '<strong>{Date.now()}</strong>'),
      'keyed.reactive.tsx': variant(
        source,
        first,
        '<span key={label} onClick={toggle}>{label}</span>',
      ),
      'conditional.reactive.tsx': variant(
        source,
        first,
        '{pinned && <span onClick={toggle}>{label}</span>}',
      ),
    });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    // The state its reads share is one unit's; a clock read or an effect keeps the client one. The
    // unit of a controlled field, or of a key that changes, stands below the other control's, whose
    // change renders it again, as a field's value is restored by after a form's reset.
    const owners = {
      conditional: [[], ['open', 'pinned']],
      field: [[], ['pinned'], ['open']],
      keyed: [[], ['pinned'], ['open']],
      'late-opaque': [['open', 'pinned']],
      mixed: [[], ['open'], ['pinned']],
      observed: [['a', 'b']],
      opaque: [['open', 'pinned']],
      'over-limit': [[], ['open'], ['pinned']],
      shared: [[], ['open'], ['pinned']],
    };
    for (const [id, states] of Object.entries(owners)) {
      expect(hookOwners(output(built, app, `${id}.client.tsx`))).toStrictEqual(states);
    }
  });
});
