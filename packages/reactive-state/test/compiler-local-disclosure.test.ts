import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assert, describe, expect, it } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { application, output, typeCheck, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FIXTURE = fileURLToPath(new URL('../../../fixtures/next-reactive-state/', import.meta.url));
const toggle = '<button onClick={() => setOpen(previous => !previous)}>Details</button>';
const panel = '{open && <p>Details of this count.</p>}';
const set = '<button onClick={() => setCount(0)}>Reset</button>';
const count = '<output>{count}</output>';
const source = [
  "import { eq } from 'drizzle-orm';",
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import { db } from '@/db';",
  "import { todos } from '@/schema';",
  'export default function Count({ id }: { id: string }) {',
  '  const [count, setCount] = useReactiveState(db.todos.where(eq(todos.id, id)).estimate);',
  '  const [open, setOpen] = useReactiveState(false);',
  `  return <section><h2>Count</h2>${count}<div>${set}</div>`,
  `    ${toggle}`,
  `    ${panel}</section>;`,
  '}',
].join('\n');

/** The components `client` declares, each from its name on. */
function unitsOf(client: string): readonly string[] {
  const [, ...units] = client.split(/^(?:export default )?function /mu);
  return units.map((unit) => unit.trimEnd());
}

/** The component of `client` whose body holds `declaration`. */
function runs(client: string, declaration: string): string | undefined {
  const body = unitsOf(client).find((text) => text.includes(declaration));
  return body?.split('(', 1)[0];
}

describe('a local disclosure beside an authority-bound counter', () => {
  const { apps, compile } = compilerApplications();

  it('passes only the authorized counter state to the parent of the local disclosure', async () => {
    const outDir = path.join(FIXTURE, '.reactive');
    const compiled = compileApp({
      appDir: path.join(FIXTURE, 'app'),
      srcDir: path.join(FIXTURE, 'reactive'),
      outDir,
    });
    const clientPath = path.join(outDir, 'counter.client.tsx');
    const client = compiled.outputs.get(clientPath);
    const view = compiled.outputs.get(path.join(outDir, 'counter.view.tsx'));
    const authority = compiled.outputs.get(path.join(outDir, 'counter.authority.mts'));

    expect(compiled.refusals).toStrictEqual([]);
    expect(client).toBe(await readFile(clientPath, 'utf8'));
    expect(client).toContain('return <><BoundCounter input0={count} /><LocalDisclosure /></>;');
    expect(client).toMatch(
      /function LocalDisclosure\(\) \{\s*const \[expanded, setExpanded\] = useReactiveState\(false\)/u,
    );
    expect(view?.match(/<Client states=\{part\.states\} \/>/gu)).toHaveLength(1);
    expect(view).not.toMatch(/LocalDisclosure|expanded|This open state/u);
    expect(authority).toMatch(
      /await requireUser\(\);\s+await assertCanEditCounter\(user, id\);\s+return \$\.client\(/u,
    );
    expect(authority).not.toMatch(/expanded|LocalDisclosure/u);
  });

  it('preserves an existing declaration named ClientRegion in strict generated TypeScript', async () => {
    const app = await application({
      'named.reactive.tsx': variant(source, 'function Count(', 'function ClientRegion('),
      'counter.reactive.tsx': source.replaceAll('setCount', 'inputs'),
      'native.reactive.tsx': `import { useState } from 'react';\n${variant(source, 'useReactiveState(false)', 'useState(false)')}`,
    });
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, 'named.client.tsx');
    const native = output(compiled, app, 'native.client.tsx');
    const nativeView = output(compiled, app, 'native.view.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(native).toMatch(
      /function ClientRegion\$2\(\) \{\s*const \[open, setOpen\] = useState\(false\)/u,
    );
    expect([native, nativeView]).toStrictEqual([
      expect.stringContaining('<ClientRegion$2 />'),
      expect.stringContaining('<Client states={part.states} />'),
    ]);
    expect(client).toContain('export default function ClientRegion(');
    expect(client).toMatch(/function ClientRegion\$2\(inputs: /u);
    expect(client).toContain('function ClientRegion$3() {');

    const counter = output(compiled, app, 'counter.client.tsx');

    expect([counter, counter]).toStrictEqual([
      expect.stringContaining('function ClientRegion(inputs$2: '),
      expect.stringContaining('const [count, inputs] = useReactiveState(inputs$2.input0);'),
    ]);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('gives the counter and the disclosure today’s children in a build that does not prove React’s runtime', async () => {
    const app = await application({
      '../next.config.mjs': 'export default {};\n',
      'plain.reactive.tsx': source,
      'named.reactive.tsx': variant(source, 'function Count(', 'function LocalDisclosure('),
      'counter.reactive.tsx': source
        .replace('function Count(', 'function BoundCounter(')
        .replaceAll('setCount', 'inputs'),
      'native.reactive.tsx': `import { useState } from 'react';\n${variant(source, 'useReactiveState(false)', 'useState(false)')}`,
    });
    apps.push(app);
    const compiled = compile(app);
    const handed = 'input0={count}';
    const own = {
      counter: 'BoundCounter',
      disclosure: 'LocalDisclosure',
      hook: 'useReactiveState',
    };
    const cases = {
      plain: { ...own, holder: 'inputs', owner: 'Count', setter: 'setCount' },
      named: {
        ...own,
        disclosure: 'LocalDisclosure$2',
        holder: 'inputs',
        owner: 'LocalDisclosure',
        setter: 'setCount',
      },
      counter: {
        ...own,
        counter: 'BoundCounter$2',
        holder: 'inputs$2',
        owner: 'BoundCounter',
        setter: 'inputs',
      },
      native: { ...own, hook: 'useState', holder: 'inputs', owner: 'Count', setter: 'setCount' },
    };

    expect(compiled.refusals).toStrictEqual([]);

    for (const [name, { counter, disclosure, holder, hook, owner, setter }] of Object.entries(
      cases,
    )) {
      const reset = set.replace('setCount', () => setter);

      // The owner hands the counter its descriptor and keeps neither state.
      expect(unitsOf(output(compiled, app, `${name}.client.tsx`))).toStrictEqual([
        [
          `${owner}(part: { readonly states: ClientPartProps['part']['states'] }) {`,
          '  const count = stateOf<States["count"]>(part, "count");',
          `  return <><${counter} ${handed} /><${disclosure} /></>;`,
          '}',
        ].join('\n'),
        [
          `${counter}(${holder}: { readonly input0: StateInput<States["count"]> }) {`,
          `  const [count, ${setter}] = useReactiveState(${holder}.input0);`,
          `  return <>${count}<div>${reset}</div>`,
          '    </>;',
          '}',
        ].join('\n'),
        [
          `${disclosure}() {`,
          `  const [open, setOpen] = ${hook}(false);`,
          `  return <>${toggle}`,
          `    ${panel}</>;`,
          '}',
        ].join('\n'),
      ]);
      expect(output(compiled, app, `${name}.view.tsx`)).toContain(
        'return <section><h2>Count</h2><Client states={part.states} /></section>;',
      );
    }

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
  });

  it('moves a counter after its disclosure with its updater capture, and retains an interleaved counter', async () => {
    const slice = `${count}<div>${set}</div>\n    ${toggle}\n    ${panel}`;
    const captured = variant(set, 'setCount(0)', 'setCount(previous => previous + count)');
    const after = `${toggle}\n    ${panel}\n    ${count}{/* keep */}<div>${captured}</div>`;
    const interleaved = `${count}\n    ${toggle}\n    ${panel}\n    <div>${set}</div>`;
    const app = await application({
      'after.reactive.tsx': variant(source, slice, after),
      'interleaved.reactive.tsx': variant(source, slice, interleaved),
    });
    apps.push(app);
    const compiled = compile(app);
    const client = output(compiled, app, 'after.client.tsx');
    const fallback = output(compiled, app, 'interleaved.client.tsx');

    expect(compiled.refusals).toStrictEqual([]);
    expect(client).toMatch(/<ClientRegion \/>\s*<ClientRegion\$2 input0=\{count\} \/>/u);
    expect(client).toContain(`${count}{/* keep */}<div>`);

    const updaterId =
      /setCount\.compiled\("([^"]+)", \{ count \}, previous => previous \+ count\)/u.exec(
        client,
      )?.[1];
    assert.isDefined(updaterId);

    expect(output(compiled, app, 'after.authority.mts')).toContain(updaterId);
    expect(fallback).toContain('<ClientRegion />');
    expect(fallback).not.toContain('function ClientRegion$2');
    expect(fallback).toContain('const [count, setCount] = useReactiveState(stateOf');
  });

  it('runs each state in the region that reads it, and in the original owner what couples the two', async () => {
    const cases = {
      panelReadsField: variant(source, 'Details of this count.', 'Count {count}'),
      buttonReadsField: variant(source, 'previous => !previous', 'count > 0'),
      nonBoolean: variant(source, 'previous => !previous', '1'),
      ownerReadsLocal: variant(source, count, '<output>{open ? count : 0}</output>'),
      capturedSetter: variant(
        source,
        '() => setCount(0)',
        '() => { setOpen(false); setCount(0); }',
      ),
      keyed: variant(source, toggle, toggle.replace('<button ', '<button key="local" ')),
      ref: variant(source, '<p>Details', '<p ref={() => {}}>Details'),
      formInput: variant(source, count, '<input value={count} readOnly />'),
      space: variant(source, `${toggle}\n    ${panel}`, `${toggle} ${panel}`),
      wrapper: variant(source, panel, `<div>${panel}</div>`),
    };
    const apart = ['ClientRegion', 'ClientRegion$2'];
    // The component that runs the counter's state, and the one that runs the disclosure's.
    const owners: Readonly<Record<keyof typeof cases, readonly string[]>> = {
      buttonReadsField: ['Count', 'ClientRegion'],
      capturedSetter: ['Count', 'Count'],
      formInput: ['ClientRegion', 'Count'],
      keyed: apart,
      nonBoolean: apart,
      ownerReadsLocal: ['Count', 'Count'],
      panelReadsField: ['Count', 'ClientRegion'],
      ref: ['Count', 'Count'],
      space: apart,
      wrapper: apart,
    };
    const app = await application(
      Object.fromEntries(
        Object.entries(cases).map(([name, code]) => [`${name}.reactive.tsx`, code]),
      ),
    );
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const found = Object.keys(cases).map((name) => {
      const client = output(compiled, app, `${name}.client.tsx`);
      const states = ['const [count, setCount] = ', 'const [open, setOpen] = '];
      return [name, states.map((state) => runs(client, state))];
    });

    expect(Object.fromEntries(found)).toStrictEqual(owners);

    for (const name of ['buttonReadsField', 'panelReadsField']) {
      expect(output(compiled, app, `${name}.client.tsx`)).toContain(
        '<ClientRegion value0={count} />',
      );
    }
  });

  it('keeps the full argument for a split counter whose updater reads a binding named part', async () => {
    const app = await application({
      'guarded.reactive.tsx': variant(source, 'setCount(0)', 'setCount(part => part + 1)'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'guarded.client.tsx')).toContain('<ClientRegion$2 />');
    expect(output(compiled, app, 'guarded.view.tsx')).toContain('<Client part={part} />');
  });
});
