import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, typeCheck, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const panel = [
  "import { useState } from 'react';",
  'export default function Panel({ title: caption }: { title: string }) {',
  '  const [count, setCount] = useState(0);',
  '  const increment = () => setCount(count + 1);',
  '  return <section><p>Counter</p><h2>{caption}</h2><div><output>{count}</output><button onClick={increment}>Add</button></div></section>;',
  '}',
].join('\n');

const retained = [
  "import { useState } from 'react';",
  'export default function Panel({ title: caption, note, suffix: end, step: amount }: { title: string; note: string; suffix: string; step: number }) {',
  "  const [draft, setDraft] = useState<typeof caption>('');",
  '  const next = () => draft + end + amount;',
  '  const append = () => setDraft(next());',
  '  return <section><h2>{caption}</h2><p>{note}</p><div><output>{draft}</output><button onClick={append}>Append</button></div></section>;',
  '}',
].join('\n');

const subscribed = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  'export default function Panel({ title: caption, note, suffix: end, initial }: { title: string; note: string; suffix: string; initial: string }) {',
  '  const [draft, setDraft] = useReactiveState(initial);',
  '  const next = (): typeof caption => draft + end;',
  '  return <section><h2>{caption}</h2><p>{note}</p><div><output>{draft}</output><button onClick={() => setDraft(next())}>Append</button></div></section>;',
  '}',
].join('\n');

describe('the input of a generated client owner', () => {
  const { apps, compile } = compilerApplications();

  it('omits the authority part when all of the owner’s dependencies are browser-local', async () => {
    const app = await application({ 'panel.reactive.tsx': panel });
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, 'panel.client.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'panel.view.tsx')).toContain(
      '<section><p>Counter</p><h2>{part.props["title"] as string}</h2><Client /></section>',
    );
    expect(client).toContain('const increment = () => setCount(count + 1);');
    expect(client).not.toMatch(/ClientPartProps|\bpart\b|\bcaption\b/u);
  });

  it('projects the wire keys of aliased props reached through an event callback and type-checks the client', async () => {
    const next =
      '(_fields?: { part: { Panel(): number }; caption: Schema.caption }) => draft + end + amount';
    const app = await application({
      'field-types.ts': 'export type caption = boolean;',
      'retained.reactive.tsx': [
        "import type * as Schema from '@/field-types';",
        variant(retained, '() => draft + end + amount', next),
      ].join('\n'),
      'subscribed.reactive.tsx': subscribed,
    });
    apps.push(app);
    const compiled = compile(app);
    const view = output(compiled, app, 'retained.view.tsx');
    const client = output(compiled, app, 'retained.client.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(view).toContain(
      '<Client suffix={part.props["suffix"] as string} step={part.props["step"] as number} />',
    );
    expect(view).toContain('<h2>{part.props["title"] as string}</h2>');
    expect(client).toContain(`const next = ${next};`);
    expect(client).toContain('const append = () => setDraft(next());');
    expect(client).not.toContain('part.props');

    expect(output(compiled, app, 'subscribed.view.tsx')).toContain(
      '<Client suffix={part.props["suffix"] as string} states={part.states} />',
    );

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('keeps the part when a callback signature uses the component’s own argument type', async () => {
    const source = variant(retained, 'step: number }', 'step: number; part?: string }');
    const app = await application({
      'self-typed.reactive.tsx': variant(
        source,
        'const next = ()',
        "const next = (_section?: Parameters<typeof Panel>[0]['part'])",
      ),
      'computed-key.reactive.tsx': variant(
        source,
        '() => draft + end + amount',
        [
          '() => {',
          '    const keyOf = <P,>(_view: (props: P) => unknown, key: keyof P) => key;',
          "    type Read = ({ [keyOf(Panel, 'part')]: text }: Record<string, string>) => typeof text;",
          '    const read: Read = () => draft;',
          '    return read({}) + end + amount;',
          '  }',
        ].join('\n'),
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
    expect(output(compiled, app, 'self-typed.view.tsx')).toContain('<Client part=');
    expect(output(compiled, app, 'computed-key.view.tsx')).toContain('<Client part=');
  });

  it('preserves the part for special keys, duplicate aliases and a state-map name collision', async () => {
    const keys = ['key', 'ref', '__self', '__source', '__proto__', 'toString', 'part', 'then'];
    const special = Object.fromEntries(
      keys.map((key) => {
        const source = retained.replaceAll('suffix:', () => `${key}:`);
        return [`special-${key}.reactive.tsx`, source];
      }),
    );
    const duplicate = variant(
      variant(retained, 'step: amount', 'suffix: amount'),
      '; step: number',
      '',
    );
    const files = {
      ...special,
      'duplicate.reactive.tsx': duplicate,
      'state-map.reactive.tsx': subscribed.replaceAll('suffix:', 'states:'),
    };
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const file of Object.keys(files)) {
      const id = path.basename(file, '.reactive.tsx');

      expect(output(compiled, app, `${id}.view.tsx`)).toContain('<Client part=');
      expect(output(compiled, app, `${id}.client.tsx`)).toContain('part.props');
    }
  });

  it('keeps the original input when the boundary or an erased type cannot be projected', async () => {
    const callback = '() => setCount(count + 1)';
    const app = await application({
      'captured.reactive.tsx': variant(panel, callback, '() => setCount(caption.length)'),
      'by-reference.reactive.tsx': variant(retained, '<p>{note}</p>', ''),
      'qualified-type.reactive.tsx': variant(
        retained,
        'useState<typeof caption>',
        'useState<string | typeof caption.length>',
      ),
      'shadowed-type.reactive.tsx': variant(
        retained,
        '() => draft + end + amount',
        '() => { type Read = (caption: number) => typeof caption; const n: ReturnType<Read> = amount; return draft + end + n; }',
      ),
      'arguments.reactive.tsx': variant(
        panel,
        callback,
        'function () { setCount(arguments.length); }',
      ),
      'opaque.reactive.tsx': variant(panel, callback, '() => setCount(eval("arguments").length)'),
      'opaque-retained.reactive.tsx': variant(
        retained,
        '() => draft + end + amount',
        'function () { return draft + end + amount + arguments.length; }',
      ),
      'occupied.reactive.tsx': retained,
    });
    apps.push(app);
    await mkdir(app.out, { recursive: true });
    await writeFile(path.join(app.out, 'occupied.view.tsx'), 'export default 1;');
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    for (const id of [
      'arguments',
      'captured',
      'opaque',
      'opaque-retained',
      'qualified-type',
      'shadowed-type',
    ]) {
      expect(output(compiled, app, `${id}.view.tsx`)).toContain('<Client part=');
    }

    expect(output(compiled, app, 'by-reference.view.tsx')).toContain('<Client part={part} />');

    expect(compiled.outputs.has(path.join(app.out, 'occupied.view.tsx'))).toBe(false);
    expect(output(compiled, app, 'occupied.client.tsx')).toContain('<h2>{caption}</h2>');
    expect(output(compiled, app, 'occupied.client.tsx')).toContain('part.props');
    expect(output(compiled, app, 'elements.ts')).toContain("from './occupied.client'");
  });
});
