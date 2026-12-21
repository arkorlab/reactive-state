import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import {
  application,
  output,
  typeCheck,
  variant,
  variantApplication,
} from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const first = '<button aria-pressed={open} onClick={toggle}>Details</button>';
const divider = '<h2>Preferences &amp; settings</h2>';
const second = '<button aria-pressed={pinned} onClick={() => setPinned(!pinned)}>Pin</button>';
const heading = '<h1>Controls</h1>';
const children = `${heading}${first}${divider}${second}`;

const third = '<button onClick={() => setCount(n => n + 1)}>{count}</button>';
const thirdDivider = '<p>Count</p>';
const frameworkImport = "import { useReactiveState } from '@arkorlab/reactive-state';";

function controls(hook = 'useState', imported = "import { useState } from 'react';"): string {
  return [
    imported,
    'export default function Controls() {',
    `  const [open, setOpen] = ${hook}(false);`,
    `  const [pinned, setPinned] = ${hook}(false);`,
    '  const nextOpen = !open;',
    '  const next = nextOpen;',
    '  const toggle = () => setOpen(next);',
    `  return <section>${children}</section>;`,
    '}',
  ].join('\n');
}

function wrappedControls(cases: Readonly<Record<string, string>>): Record<string, string> {
  const source = controls();
  const files: Record<string, string> = {};
  for (const [id, markup] of Object.entries(cases)) {
    files[`${id}.reactive.tsx`] = variant(source, children, markup);
  }
  return files;
}

function threeControls(markup = `${children}${thirdDivider}${third}`): string {
  const source = controls(
    'useReactiveState',
    `${frameworkImport}\nimport { useState as Control3 } from 'react';`,
  );
  return variant(
    variant(
      source,
      '  const nextOpen',
      '  const [count, setCount] = Control3(0);\n  const nextOpen',
    ),
    children,
    markup,
  );
}

const seededToggle = variant(
  variant(controls(), 'Controls()', 'Controls({ initial }: { initial: boolean })'),
  'useState(false);\n  const [pinned',
  'useState(initial);\n  const [pinned',
);

const stepCounter = '<button onClick={increment}>{count}</button>';
const nativeThree = [
  "import { useState } from 'react';",
  'export default function Controls({ start: initial, step }: { start: boolean; step: number }) {',
  '  const seed = initial;',
  '  const [open, setOpen] = useState(seed);',
  '  const [pinned, setPinned] = useState(false);',
  '  const [count, setCount] = useState(0);',
  '  const toggle = () => setOpen(!open);',
  '  const increment = () => setCount(current => current + step);',
  `  return <section>${children}${thirdDivider}${stepCounter}</section>;`,
  '}',
].join('\n');

const mixedPair = `${frameworkImport}\n${variant(
  seededToggle,
  '[pinned, setPinned] = useState(false)',
  '[pinned, setPinned] = useReactiveState(false)',
)}`;
const mixedThree = `${frameworkImport}\n${variant(
  nativeThree,
  'useState(false)',
  'useReactiveState(false)',
)}`;

const increment = 'const increment = () => setCount(count + 1);';
const counter = [
  "import { useState } from 'react';",
  'export default function Counter() {',
  '  const [count, setCount] = useState(0);',
  `  ${increment}`,
  `  return <section>${heading}${stepCounter}</section>;`,
  '}',
].join('\n');

describe('independent JSX controls', () => {
  const { apps, compile } = compilerApplications();

  it('omits the part only for a single native button with no observable input', async () => {
    const fixed = '<Commands projectId="p" id="fixed" />';
    const app = await application({
      'counter.reactive.tsx': counter,
      'slots.reactive.tsx': `import Commands from '@/components/todo-commands.reactive';\n${variant(counter, heading, fixed)}`,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'counter.view.tsx')).toContain(`${heading}<Client />`);
    expect(output(compiled, app, 'slots.view.tsx')).toContain('{part.slots["s0"]}<Client />');

    for (const id of ['counter', 'slots']) {
      const client = output(compiled, app, `${id}.client.tsx`);

      expect(client).toContain('export default function Counter()');
      expect(client).toContain(stepCounter);
      expect(client).not.toMatch(/ClientPartProps|slotOf/u);
    }

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps a view-only caption beside a native button with no inputs', async () => {
    const caption = '<h1>{label}</h1>';
    const fixed = '<Commands projectId="p" id="fixed" />';
    const labelled = variant(
      variant(counter, 'Counter()', 'Counter({ title: label }: { title: string })'),
      heading,
      caption,
    );
    const app = await application({
      'caption.reactive.tsx': labelled,
      'slots.reactive.tsx': `import Commands from '@/components/todo-commands.reactive';\n${variant(labelled, caption, caption + fixed)}`,
      'retained.reactive.tsx': variant(
        labelled,
        stepCounter,
        '<button title={label} onClick={increment}>{count}</button>',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const inserts = { caption: '', slots: '{part.slots["s0"]}' };
    for (const [id, slot] of Object.entries(inserts)) {
      const view = output(compiled, app, `${id}.view.tsx`);

      expect(view).toContain(`<h1>{part.props["title"] as string}</h1>${slot}<Client />`);
      expect(view).toContain('View({ part }: ClientPartProps)');
      expect(output(compiled, app, `${id}.client.tsx`)).not.toMatch(/ClientPartProps|label/u);
    }

    expect(output(compiled, app, 'retained.view.tsx')).toContain(
      '<Client p0={part.props["title"] as string} />',
    );

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps the original input when a button can inspect its arguments or its view path is occupied', async () => {
    const inputs = {
      arguments: 'const increment = function () { setCount(arguments[0] ? count : 0); };',
      eval: 'const increment = () => setCount(eval("arguments")[0].part ? count : 0);',
      part: 'const increment = () => setCount(typeof part === "undefined" ? count : 0);',
    };
    const files: Record<string, string> = { 'occupied.reactive.tsx': counter };
    for (const [id, value] of Object.entries(inputs)) {
      files[`${id}.reactive.tsx`] = variant(counter, increment, value);
    }
    const app = await application(files);
    apps.push(app);
    await mkdir(app.out, { recursive: true });
    await writeFile(path.join(app.out, 'occupied.view.tsx'), 'export default 1;');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const id of Object.keys(inputs)) {
      expect(output(compiled, app, `${id}.view.tsx`)).toContain('<Client part={part} />');
    }

    expect(compiled.outputs.has(path.join(app.out, 'occupied.view.tsx'))).toBe(false);
    expect(output(compiled, app, 'occupied.client.tsx')).toContain(heading);
    expect(output(compiled, app, 'elements.ts')).toContain("from './occupied.client'");
  });

  it('emits two prop-free controls and keeps the markup between them in the registered view', async () => {
    const cases = {
      toggles: controls(),
      local: controls('useReactiveState', frameworkImport),
      alias: controls('useLocal', "import { useState as useLocal } from 'react';"),
      namespace: controls('React.useState', "import * as React from 'react';"),
      collision: controls('FirstControl', "import { useState as FirstControl } from 'react';"),
    };
    const app = await application(
      Object.fromEntries(
        Object.entries(cases).map(([id, source]) => [`${id}.reactive.tsx`, source]),
      ),
    );
    apps.push(app);
    await mkdir(app.out, { recursive: true });
    await writeFile(path.join(app.out, 'toggles.client.ts'), 'export default function Custom() {}');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const id of Object.keys(cases)) {
      const view = output(compiled, app, `${id}.view.tsx`);
      const client = output(compiled, app, `${id}.client.tsx`);

      expect(view).toContain(`<FirstControl />${divider}<SecondControl />`);
      expect(client).not.toMatch(/Preferences|<section>|<h1>/u);
      expect(client).toContain(first);
      expect(client).toContain(second);
      expect(client.match(/\(false\)/gu)).toHaveLength(2);
      expect(output(compiled, app, 'elements.ts')).toContain(`from './${id}.view.tsx'`);
    }

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps a fixed slot between the owners of two disjoint state closures and moves unary wrappers with them', async () => {
    const slot = '<Commands projectId="p" id="fixed" />';
    const shown = '<span>{n}</span><button onClick={inc}>+</button>';
    const left = `<div>${shown}</div>`;
    const right = "<button onClick={toggle}>{open ? 'Close' : 'Open'}</button>";
    const original = `<section>${left}${slot}<aside>${right}</aside></section>`;
    const source = [
      "import { useState } from 'react';",
      "import Commands from '@/components/todo-commands.reactive';",
      'export default function Panel() {',
      '  const [n, setN] = useState(0);',
      '  const [open, setOpen] = useState(false);',
      '  const inc = () => setN(n + 1);',
      '  const toggle = () => setOpen(!open);',
      `  return ${original};`,
      '}',
    ].join('\n');
    const firstRef = '<FirstControl />';
    const secondRef = '<SecondControl />';
    const wrapping = (markup: string, name: string): string => {
      const around = markup.replace(right, () => `<${name} />`);
      return `  return ${around};`;
    };
    const fixed = '{part.slots["s0"]}';
    const pair = `${firstRef}${fixed}${secondRef}`;
    // Seven fixed slots make the original two-owner cut affordable with two nested hosts.
    const slots = Array.from({ length: 7 }, (_, i) => `{part.slots["s${String(i)}"]}`).join('');
    const projections = [
      ['two-owners', `<section>${pair}</section>`, left, `<aside>${right}</aside>`],
      ['wrapped', `<main>${pair}</main>`, `<aside>${left}</aside>`, right],
      [
        'nested',
        `<section>${firstRef}${slots}${secondRef}</section>`,
        left,
        `<aside><div>${right}</div></aside>`,
      ],
      [
        'trivia',
        `<section>${pair}</section>`,
        left,
        `<aside>\n  {/* button */}\n  ${right}\n</aside>`,
      ],
      ['literal', `<li>${pair}</li>`, left, `<i id="x">${right}</i>`],
      ['space', `<nav>${firstRef}${fixed}<div> ${secondRef}</div></nav>`, left, right],
      [
        'fragment',
        `<section>${firstRef}${fixed}<aside><>${secondRef}</></aside></section>`,
        left,
        right,
      ],
    ] as const;
    const retained = {
      capture: variant(source, 'setOpen(!open)', 'setOpen(!open && n > 0)'),
      keyed: variant(source, '<div>', '<div key={n}>'),
      guarded: variant(source, left, `{open && ${left}}`),
      wrapperKey: variant(source, '<aside>', '<aside key="fixed">'),
      ref: variant(source, '<aside>', '<aside ref={() => {}}>'),
      spread: variant(source, '<aside>', '<aside {...{ title: "Panel" }}>'),
      emptyText: variant(source, right, `{''}${right}`),
      deep: variant(source, right, `<div>${right}</div>`),
      form: variant(source, '<aside>', '<form>').replace('</aside>', '</form>'),
      clock: variant(source, 'setOpen(!open)', 'setOpen(Date.now() > 0 && !open)'),
      large: variant(
        source,
        left,
        left.replace('<span>', () => `${'<span />'.repeat(256)}<span>`),
      ),
      heavy: variant(source, '<section>', `<section title="${'x'.repeat(256)}">`),
    };
    const files = Object.fromEntries(
      Object.entries(retained).map(([id, body]) => [`${id}.reactive.tsx`, body]),
    );
    for (const [id, view, firstOwner, secondOwner] of projections) {
      const body = view
        .replace(firstRef, () => firstOwner)
        .replace(secondRef, () => secondOwner)
        .replaceAll(/\{part\.slots\["s\d+"\]\}/gu, () => slot);
      files[`${id}.reactive.tsx`] = variant(source, original, body);
    }
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [id, markup, firstMarkup, secondMarkup] of projections) {
      const view = output(compiled, app, `${id}.view.tsx`);
      const client = output(compiled, app, `${id}.client.tsx`);

      expect(view).toContain(markup);
      expect(view).toContain('Object.hasOwn(part.slots, "s0")');

      // Each state is run by the elements that read it alone, under the wrapper its owner writes.
      const within = secondMarkup === right ? [] : ['ClientRegion$2'];
      const [owner = 'SecondControl'] = within;

      const units = [
        [
          'function FirstControl() {',
          `  return ${firstMarkup.replace(shown, () => '<ClientRegion />')};`,
        ],
        [
          'function ClientRegion() {',
          '  const [n, setN] = useState(0);',
          '  const inc = () => setN(n + 1);',
          `  return <>${shown}</>;`,
        ],
        [
          `function ${owner}() {`,
          '  const [open, setOpen] = useState(false);',
          '  const toggle = () => setOpen(!open);',
          `  return ${right};`,
        ],
        ['function SecondControl() {', ...within.map((name) => wrapping(secondMarkup, name))],
      ].map((lines) => lines.join('\n'));

      expect(units.filter((unit) => !client.includes(unit))).toStrictEqual([]);
      expect(client.match(/useState\(/gu)).toHaveLength(2);
      expect(client).not.toMatch(/slotOf|<main>|<section>/u);
    }

    for (const id of Object.keys(retained)) {
      const client = output(compiled, app, `${id}.client.tsx`);

      expect({
        client,
        view: compiled.outputs.has(path.join(app.out, `${id}.view.tsx`)),
      }).toStrictEqual({
        client: expect.stringContaining('slotOf(part, "s0")'),
        view: false,
      });
    }
  });

  it('passes only the scalar props each button reads through its hooks, closures and JSX', async () => {
    const source = [
      "import { useState } from 'react';",
      'export default function Controls({ start: seed, step, ref: caption, allowed }: {',
      '  start: number; step: number; ref: string; allowed: boolean;',
      '}) {',
      "  if (!allowed) throw new Error('Denied');",
      '  const [count, setCount] = useState(seed);',
      '  const [open, setOpen] = useState(false);',
      '  const delta = step;',
      '  const increment = () => setCount(previous => previous + delta);',
      '  return <section><button onClick={increment}>{count}</button>',
      `    ${divider}<button onClick={() => setOpen(!open)}>{open ? caption : "Closed"}</button></section>;`,
      '}',
    ].join('\n');
    const app = await application({
      'counter.reactive.tsx': source,
      'seeded.reactive.tsx': variant(
        seededToggle,
        children,
        `<div>${first}</div>${divider}<aside>${second}</aside>`,
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'seeded.view.tsx')).toContain(
      `<div><FirstControl p0={part.props["initial"] as boolean} /></div>${divider}<aside><SecondControl /></aside>`,
    );
    expect(output(compiled, app, 'counter.authority.mts')).toContain("throw new Error('Denied')");

    const view = output(compiled, app, 'counter.view.tsx');
    const client = output(compiled, app, 'counter.client.tsx');

    expect(view).toContain(
      '<FirstControl p0={part.props["start"] as number} p1={part.props["step"] as number} />\n' +
        `    ${divider}<SecondControl p0={part.props["ref"] as string} />`,
    );
    expect(client).toContain('function FirstControl({ p0: seed, p1: step }:');
    expect(client).toContain('function SecondControl({ p0: caption }:');
    expect(client).not.toMatch(/allowed|Preferences/u);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('follows constant aliases of a scalar prop into a single button’s state initializer', async () => {
    const firstHook = 'const [open, setOpen] = useState(initial);';
    const secondHook = 'const [pinned, setPinned] = useState(false);';
    const initialized = 'const [open, setOpen] = useState(seed);';
    const alias = 'const seed = initial;';
    const chain = 'const value = initial;\n  const seed = value;';
    const aliased = variant(seededToggle, firstHook, `${alias}\n  ${initialized}`);
    const app = await application({
      'alias.reactive.tsx': aliased,
      'chain.reactive.tsx': variant(aliased, alias, chain),
      'shared.reactive.tsx': variant(
        aliased,
        secondHook,
        'const [pinned, setPinned] = useState(seed);',
      ),
      'other-state.reactive.tsx': variant(
        seededToggle,
        secondHook,
        'const seed = open;\n  const [pinned, setPinned] = useState(seed);',
      ),
      'derived.reactive.tsx': variant(aliased, alias, 'const seed = initial ? false : true;'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const name of ['shared', 'other-state', 'derived']) {
      expect(output(compiled, app, `${name}.view.tsx`)).toContain('<Client part={part} />');
    }

    const initials = Object.entries({ alias, chain });
    for (const [name, declarations] of initials) {
      expect(output(compiled, app, `${name}.client.tsx`)).toContain(
        `${declarations}\n  ${initialized}`,
      );
      expect(output(compiled, app, `${name}.view.tsx`)).toContain(
        `<FirstControl p0={part.props["initial"] as boolean} />${divider}<SecondControl />`,
      );
    }
  });

  it('projects disjoint props for three native buttons in direct and nested layouts', async () => {
    const layouts = {
      direct: stepCounter,
      nested: `<aside>${stepCounter}</aside>`,
    };
    const app = await application({
      'direct.reactive.tsx': nativeThree,
      'nested.reactive.tsx': variant(nativeThree, stepCounter, layouts.nested),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [id, tail] of Object.entries(layouts)) {
      const last = tail.replace(stepCounter, '<Control3 p0={part.props["step"] as number} />');

      expect(output(compiled, app, `${id}.view.tsx`)).toContain(
        `${heading}<FirstControl p0={part.props["start"] as boolean} />${divider}<SecondControl />${thirdDivider}${last}`,
      );
      expect(output(compiled, app, `${id}.client.tsx`)).toContain('function Control3({ p0: step }');
    }

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('emits three independent local states from one client module in JSX order', async () => {
    const nested = variant(
      controls('useReactiveState', frameworkImport),
      children,
      `<div>${first}</div>${divider}<aside>${second}</aside>`,
    );
    const app = await application({
      'three.reactive.tsx': threeControls(),
      'local-pair.reactive.tsx': nested,
    });
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, 'three.client.tsx');
    const view = output(compiled, app, 'three.view.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(view).toContain(
      "import Client, { FirstControl, SecondControl, Control3 } from './three.client.tsx'",
    );
    expect(view).toContain(
      `${heading}<FirstControl />${divider}<SecondControl />${thirdDivider}<Control3 />`,
    );
    expect(client).not.toMatch(/Preferences|<p>Count<\/p>|<section>|<h1>/u);
    expect(client.match(/(?:useReactiveState|Control3)\((?:false|0)\)/gu)).toStrictEqual([
      'useReactiveState(false)',
      'useReactiveState(false)',
      'Control3(0)',
    ]);
    expect(client.match(/import \{ useReactiveState \}/gu)).toHaveLength(1);
    expect(output(compiled, app, 'local-pair.view.tsx')).toContain(
      `<div><FirstControl /></div>${divider}<aside><SecondControl /></aside>`,
    );

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('registers the nested preferences route with three controls in their original branches', async () => {
    const app = await variantApplication(['probe-nested-controls']);
    apps.push(app);
    const compiled = compile(app);
    const id = 'components/display-preferences';
    const wrapped = output(compiled, app, `${id}.view.tsx`);

    expect(compiled.refusals).toStrictEqual([]);
    expect(compiled.manifest?.routes.map((route) => route.route)).toContain('/display-preferences');
    expect(output(compiled, app, 'elements.ts')).toContain(`from './${id}.view.tsx'`);
    expect(wrapped).toMatch(
      /<div>\s*<FirstControl \/>\s*<\/div>\s*<h2>Contrast<\/h2>\s*<aside>\s*<SecondControl \/>/u,
    );
    expect(wrapped).toMatch(/<\/section>\s*<h2>Quick access<\/h2>\s*<footer>\s*<Control3 \/>/u);
    expect(output(compiled, app, `${id}.client.tsx`)).not.toMatch(
      /<main>|<section>|<aside>|Quick access|<footer>/u,
    );

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('projects native scalar inputs beside a browser-local framework button', async () => {
    const app = await application({
      'pair.reactive.tsx': mixedPair,
      'three.reactive.tsx': mixedThree,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'pair.view.tsx')).toContain(
      `<FirstControl p0={part.props["initial"] as boolean} />${divider}<SecondControl />`,
    );
    expect(output(compiled, app, 'three.view.tsx')).toContain(
      `<FirstControl p0={part.props["start"] as boolean} />${divider}<SecondControl />${thirdDivider}<Control3 p0={part.props["step"] as number} />`,
    );

    for (const id of ['pair', 'three']) {
      const client = output(compiled, app, `${id}.client.tsx`);

      expect(client).toContain(
        'function SecondControl() {\n  const [pinned, setPinned] = useReactiveState(false);',
      );
      expect(client).not.toMatch(/stateOf|localOf/u);
    }
    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps one owner for connected controls, authority state and unsupported prop placement', async () => {
    const source = threeControls();
    const cases = {
      sharedProp: variant(nativeThree, 'current + step', 'current + (initial ? step : 0)'),
      mixedShared: variant(mixedPair, 'setPinned(!pinned)', 'setPinned(initial)'),
      frameworkValue: variant(
        variant(mixedPair, 'useState(initial)', 'useState(false)'),
        'aria-pressed={pinned}',
        'aria-pressed={initial}',
      ),
      frameworkHandler: variant(
        variant(
          variant(mixedPair, 'useState(initial)', 'useState(false)'),
          '  return',
          '  const pin = () => setPinned(initial);\n  return',
        ),
        'onClick={() => setPinned(!pinned)}',
        'onClick={pin}',
      ),
      adjacent: threeControls(`${children}${third}`),
      whitespace: threeControls(`${children} {/* divide */} ${third}`),
      shared: variant(source, 'setCount(n => n + 1)', 'setCount(n => n + (open ? 1 : 0))'),
      duplicate: variant(source, `${thirdDivider}${third}`, `${thirdDivider}${second}`),
      misplaced: threeControls(`${children}<aside>${thirdDivider}${third}</aside>`),
      outside: threeControls(
        `${first}${divider}<section>${second}<aside>${third}</aside></section>${thirdDivider}`,
      ),
      emptyFragment: threeControls(`${children}<>{/* divider */}</><aside>${third}</aside>`),
      conditional: threeControls(`${children}${thirdDivider}{open && <aside>${third}</aside>}`),
      input: variant(
        source,
        third,
        '<input type="button" onClick={() => setCount(count + 1)} value={count} />',
      ),
      authority: variant(
        variant(source, 'Controls()', 'Controls({ initial }: { initial: boolean })'),
        '[open, setOpen] = useReactiveState(false)',
        '[open, setOpen] = useReactiveState(initial)',
      ),
    };
    const app = await application(
      Object.fromEntries(Object.entries(cases).map(([id, code]) => [`${id}.reactive.tsx`, code])),
    );
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const id of Object.keys(cases)) {
      const client = output(compiled, app, `${id}.client.tsx`);

      expect(client).toContain('export default function Controls(');
      expect(client).toContain(divider);
      expect(client).not.toContain('function FirstControl(');
    }
  });

  it('keeps authorization on the authority and signed numeric literals with their button', async () => {
    const offsetButton =
      '<button onClick={() => setOffset(-2)}>{offset === -2 ? "Minimum" : offset}</button>';
    const app = await application({
      'signed.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Signed({ allowed }: { allowed: boolean }) {',
        "  if (!allowed) throw new Error('Denied');",
        '  const [offset, setOffset] = useState(-1);',
        '  const [open, setOpen] = useState(false);',
        `  return <section>${offsetButton}${divider}`,
        '    <button onClick={() => setOpen(!open)}>{open}</button></section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, 'signed.client.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'signed.authority.mts')).toContain("throw new Error('Denied')");
    expect(output(compiled, app, 'signed.view.tsx')).toContain(`<FirstControl />${divider}`);
    expect(client).toContain('useState(-1)');
    expect(client).toContain(offsetButton);
    expect(client).not.toMatch(/allowed|<h2>/u);
  });

  it('preserves literal wrapper branches and intervening markup around nested independent buttons', async () => {
    const left = `<div className="left"><label>Left ${first}</label></div>`;
    const right = `<><aside><div>${second}</div></aside></>`;
    const separated = `${left}${divider}${right}`;
    const cases = {
      branches: `${heading}${separated}<footer>End</footer>`,
      common: `${heading}<main><><section>${separated}</section></></main>`,
      mixed: `${first} / ${right}`,
    };
    const app = await application(wrappedControls(cases));
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [id, markup] of Object.entries(cases)) {
      const view = output(compiled, app, `${id}.view.tsx`);
      const client = output(compiled, app, `${id}.client.tsx`);

      expect(view).toContain(
        markup.replace(first, '<FirstControl />').replace(second, '<SecondControl />'),
      );
      expect(client).toContain(first);
      expect(client).toContain(second);
      expect(client).not.toMatch(/<aside>|<label>|<section>|Preferences|<main>/u);
    }
  });

  it('keeps a single hook owner for unsafe nested paths and branches without a static separator', async () => {
    const pair = `<div>${first}</div>${divider}<aside>${second}</aside>`;
    const click = 'onClick={toggle}';
    const cases = {
      keyed: `<div key={open ? 'shown' : 'hidden'}>${pair}</div>`,
      referenced: `<div ref={() => {}}>${pair}</div>`,
      spread: `<div {...{title: 'group'}}>${first}</div>${divider}${second}`,
      event: `<div ${click}>${pair}</div>`,
      opaque: `<fieldset>${pair}</fieldset>`,
      conditional: `{open && <div>${first}</div>}${divider}<div>${second}</div>`,
      third: `<main>${pair}${divider}<button ${click}>Extra</button></main>`,
      shared: variant(pair, 'setPinned(!pinned)', 'setPinned(next)'),
      input: `<main>${pair}<input /></main>`,
      misplaced: `${divider}<main><div>${first}</div><aside>${second}</aside></main>`,
      whitespace: `<main><div>${first}</div> {/* separator comment */} <aside>${second}</aside></main>`,
    };
    const app = await application(wrappedControls(cases));
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const id of Object.keys(cases)) {
      const client = output(compiled, app, `${id}.client.tsx`);

      expect(client).toContain('export default function Controls(');
      expect(client).not.toContain('FirstControl');
    }
  });

  it('preserves the single owner for connected or unproven declarations and whole-client fallback on a view collision', async () => {
    const source = controls();
    const cases = {
      sharedProp: variant(seededToggle, 'setPinned(!pinned)', 'setPinned(initial)'),
      optionalProp: variant(seededToggle, 'initial: boolean', 'initial?: boolean'),
      capture: variant(source, '() => setPinned(!pinned)', '() => setPinned(next)'),
      sharedHandler: variant(
        source,
        '() => setPinned(!pinned)',
        '() => { toggle(); setPinned(!pinned); }',
      ),
      typeCapture: variant(source, 'const next =', 'const next: typeof pinned ='),
      lazy: variant(
        source,
        'const [open, setOpen] = useState(false)',
        'const [open, setOpen] = useState(() => false)',
      ),
      effect: variant(
        source,
        'const nextOpen = !open;',
        'const nextOpen = Date.now() > 0 && !open;',
      ),
      keyed: variant(source, first, first.replace('<button ', '<button key={open ? 1 : 0} ')),
      conditional: variant(source, first, `{open && ${first}}`),
      checkbox: variant(
        source,
        second,
        '<input type="checkbox" checked={pinned} onChange={() => setPinned(!pinned)} />',
      ),
      inputButton: variant(
        source,
        second,
        '<input type="button" value={pinned ? "On" : "Off"} onClick={() => setPinned(!pinned)} />',
      ),
      radios: variant(
        variant(
          source,
          first,
          '<input type="radio" name="group" checked={open} onChange={toggle} />',
        ),
        second,
        '<input type="radio" name="group" checked={pinned} onChange={() => setPinned(!pinned)} />',
      ),
    };
    const fixed = `<ClientRegion>${divider}</ClientRegion>`;
    const handed = '{fixedMarkup}';
    const inner = '<ClientRegion$2 />';
    type Returns = (open: string, pinned: string) => readonly string[];
    const together: Returns = (open, pinned) => [fixed, `<>${open}${handed}${pinned}</>`];
    const inside: Returns = (open, pinned) => [fixed, `<>${open}${handed}${inner}</>`, pinned];
    const whole: Returns = (open, pinned) => [`<>${open}${divider}${pinned}</>`];
    // What each unit of a case's client returns, of the JSX that reads either state.
    const returns: Readonly<Record<keyof typeof cases, Returns>> = {
      capture: together,
      checkbox: inside,
      conditional: (open, pinned) => [`<>${fixed}${inner}</>`, `<>${open}${handed}</>`, pinned],
      effect: whole,
      inputButton: inside,
      keyed: (open, pinned) => [fixed, `<>${inner}${handed}${pinned}</>`, open],
      lazy: (open, pinned) => [`<><ClientRegion />${divider}${inner}</>`, open, pinned],
      optionalProp: (open, pinned) => [`<>${open}${divider}<ClientRegion /></>`, pinned],
      radios: together,
      sharedHandler: together,
      sharedProp: whole,
      typeCapture: together,
    };
    const app = await application({
      ...Object.fromEntries(
        Object.entries(cases).map(([id, code]) => [`${id}.reactive.tsx`, code]),
      ),
      'occupied.reactive.tsx': seededToggle,
    });
    apps.push(app);
    await mkdir(app.out, { recursive: true });
    await writeFile(path.join(app.out, 'occupied.view.tsx'), 'export default 1;');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const [id, drawn] of Object.entries(returns)) {
      const code = cases[id as keyof typeof cases];
      const client = output(compiled, app, `${id}.client.tsx`);
      const jsx = code.slice(code.indexOf(heading) + heading.length, code.indexOf('</section>'));
      const [open = '', pinned = ''] = jsx.split(divider, 2);
      const returned = client.split('\n').filter((line) => line.startsWith('  return '));
      const owner = ['optionalProp', 'sharedProp'].includes(id)
        ? '<Client part={part} />'
        : '<Client />';

      expect(client).toContain('export default function Controls(');
      expect(client.match(/const \[(?:open|pinned), set\w+\] = useState\(/gu)).toHaveLength(2);
      expect(returned).toStrictEqual(drawn(open, pinned).map((each) => `  return ${each};`));
      expect(output(compiled, app, `${id}.view.tsx`)).toContain(owner);
    }

    expect(compiled.outputs.has(path.join(app.out, 'occupied.view.tsx'))).toBe(false);
    expect(output(compiled, app, 'occupied.client.tsx')).toContain(
      children.replace(second, '<ClientRegion />'),
    );
    expect(output(compiled, app, 'elements.ts')).toContain("from './occupied.client'");
  });

  it('keeps adjacent private controls behind one reference with their own ordered declarations', async () => {
    const app = await application({ 'adjacent.reactive.tsx': variant(controls(), divider, '') });
    apps.push(app);
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);
    expect(output(built, app, 'adjacent.view.tsx')).toContain('<Client />');

    const client = output(built, app, 'adjacent.client.tsx');
    const [parent, left, right] = client.split(/function ClientRegion(?:\$2)?\(/u, 3);

    expect(parent).toContain('return <><ClientRegion /><ClientRegion$2 /></>;');
    expect(parent).not.toContain('useState(false)');
    expect(left?.trim()).toBe(
      [
        ') {',
        '  const [open, setOpen] = useState(false);',
        '  const nextOpen = !open;',
        '  const next = nextOpen;',
        '  const toggle = () => setOpen(next);',
        `  return ${first};`,
        '}',
      ].join('\n'),
    );
    expect(right?.trim()).toBe(
      [') {', '  const [pinned, setPinned] = useState(false);', `  return ${second};`, '}'].join(
        '\n',
      ),
    );
  });
});
