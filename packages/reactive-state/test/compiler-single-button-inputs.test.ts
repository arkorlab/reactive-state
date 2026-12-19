import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, typeCheck, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const button = '<button onClick={add}>{count}</button>';
const title = '<h1>{title}</h1>';
const counter = [
  "import { useState } from 'react';",
  'export default function Counter({ initialSize: size, title }: { initialSize: number; title: string }) {',
  '  const seed = size;',
  '  const [count, setCount] = useState(seed);',
  '  const add = () => setCount(current => current + size);',
  `  return <section>${title}${button}</section>;`,
  '}',
].join('\n');
const fixed = '<Commands projectId="p" id="fixed" />';
const commands = "import Commands from '@/components/todo-commands.reactive';";

describe('single extracted button inputs', () => {
  const { apps, compile } = compilerApplications();

  it('projects only the scalar read by a native button or no input for a browser-local framework state', async () => {
    const fixedCounter = variant(counter, '  const seed = size;\n  ', '  ').replace(
      'useState(seed)',
      'useState(0)',
    );
    const local = [
      commands,
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      'export default function Local({ title }: { title: string }) {',
      '  const [open, setOpen] = useReactiveState(false);',
      `  return <section>${title}${fixed}<button onClick={() => setOpen(!open)}>{open ? "Close" : "Open"}</button></section>;`,
      '}',
    ].join('\n');
    const sharedButton = '<button onClick={() => setLabel(title)}>{label}</button>';
    const shared = [
      commands,
      "import { useState } from 'react';",
      'export default function Shared({ title }: { title: string }) {',
      '  const [label, setLabel] = useState(title);',
      `  return <section>${title}${fixed}${sharedButton}</section>;`,
      '}',
    ].join('\n');
    const app = await application({
      'counter.reactive.tsx': counter,
      'fixed.reactive.tsx': `${commands}\n${variant(fixedCounter, button, button + fixed)}`,
      'seeded.reactive.tsx': `${commands}\n${variant(counter, button, fixed + button)}`,
      'shared.reactive.tsx': shared,
      'local.reactive.tsx': local,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'counter.client.tsx');
    const narrow = '<Client p0={part.props["initialSize"] as number} />';
    const caption = '<h1>{part.props["title"] as string}</h1>';
    const slot = '{part.slots["s0"]}';

    const views = {
      counter: narrow,
      fixed: narrow + slot,
      seeded: slot + narrow,
      shared: `${slot}<Client p0={part.props["title"] as string} />`,
      local: `${slot}<Client />`,
    };
    const seeded = output(compiled, app, 'seeded.client.tsx');

    for (const [id, contents] of Object.entries(views)) {
      expect(output(compiled, app, `${id}.view.tsx`)).toContain(caption + contents);
    }

    expect(client).toContain(
      'export default function Counter({ p0: size }: { readonly p0: number })',
    );
    expect(seeded).toContain('useState(seed)');
    expect(seeded).not.toMatch(/slotOf|Commands|<h1>|ClientPartProps/u);
    expect(output(compiled, app, 'local.client.tsx')).toContain('export default function Local()');

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('preserves the existing client contract for additional, optional, opaque or authority inputs and occupied view paths', async () => {
    const source = variant(counter, title, '<h1>Size</h1>');
    const inputs = {
      additional: variant(source, button, '<button title={title} onClick={add}>{count}</button>'),
      optional: variant(source, 'initialSize: number', 'initialSize?: number'),
      object: variant(source, 'initialSize: number', 'initialSize: { length: number }'),
      typed: variant(source, 'useState(seed)', 'useState<typeof size>(seed)'),
      args: variant(
        source,
        '() => setCount(current => current + size)',
        'function () { setCount(arguments.length ? count : size); }',
      ),
      eval: variant(source, 'current + size', 'current + eval("size")'),
      part: variant(source, 'current + size', 'current + part.props.initialSize'),
    };
    const authority = [
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      'export default function Seed({ initial }: { initial: number }) {',
      '  const [count, setCount] = useReactiveState(initial);',
      '  return <section><h1>Size</h1><button onClick={() => setCount(count + 1)}>{count}</button></section>;',
      '}',
    ].join('\n');
    const app = await application({
      ...Object.fromEntries(
        Object.entries(inputs).flatMap(([id, code]) => {
          const withSlot = variant(code, '</section>', `${fixed}</section>`);
          return [
            [`${id}.reactive.tsx`, code],
            [`fixed-${id}.reactive.tsx`, `${commands}\n${withSlot}`],
          ];
        }),
      ),
      'authority.reactive.tsx': authority,
      'occupied.reactive.tsx': source,
      'fixed-occupied.reactive.tsx': `${commands}\n${variant(source, button, button + fixed)}`,
    });
    apps.push(app);
    await mkdir(app.out, { recursive: true });
    await writeFile(path.join(app.out, 'occupied.view.tsx'), 'export default 1;');
    await writeFile(path.join(app.out, 'fixed-occupied.view.tsx'), 'export default 1;');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const id of Object.keys(inputs)) {
      expect(output(compiled, app, `${id}.view.tsx`)).toContain('<Client part={part} />');
      expect(compiled.outputs.has(path.join(app.out, `fixed-${id}.view.tsx`))).toBe(false);
      expect(output(compiled, app, `fixed-${id}.client.tsx`)).toContain('slotOf(part, "s0")');
    }

    expect(output(compiled, app, 'authority.view.tsx')).toContain(
      '<Client states={part.states} />',
    );

    for (const occupied of ['occupied', 'fixed-occupied']) {
      const client = output(compiled, app, `${occupied}.client.tsx`);

      expect(client).toContain('ClientPartProps');
      expect(client.includes('slotOf(part, "s0")')).toBe(occupied === 'fixed-occupied');
      expect(compiled.outputs.has(path.join(app.out, `${occupied}.view.tsx`))).toBe(false);
    }
  });
});
