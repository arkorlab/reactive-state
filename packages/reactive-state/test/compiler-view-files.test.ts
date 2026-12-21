import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { compileProject } from '../src/next/compile-on-build.ts';
import { application, cli, typeCheck } from './fixtures/application.ts';

const COUNTER = [
  "import { useState } from 'react';",
  'export default function Counter() {',
  '  const [count, setCount] = useState(0);',
  '  return <section><h2>Count</h2><button onClick={() => setCount(count + 1)}>{count}</button></section>;',
  '}',
].join('\n');
const OWN = "export default 'application module';\n";
const projects: string[] = [];

function project(): { root: string; src: string; out: string; stem: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'reactive-view-output-'));
  projects.push(root);
  const src = path.join(root, 'src');
  mkdirSync(path.join(src, 'app'), { recursive: true });
  writeFileSync(path.join(src, 'counter.reactive.tsx'), COUNTER);
  const out = path.join(root, '.reactive');
  mkdirSync(out);
  return { out, root, src, stem: path.join(out, 'counter.view') };
}

describe('application files at an optional client view import', () => {
  afterEach(() => {
    for (const root of projects.splice(0)) rmSync(root, { force: true, recursive: true });
  });

  it('preserves a handwritten tsx module and writes a current fallback through the CLI', () => {
    const { src, out, stem } = project();
    const args = [src, '--out', out, '--app', path.join(src, 'app')];
    writeFileSync(`${stem}.tsx`, OWN);

    expect(cli(...args).status).toBe(0);
    expect(cli(...args, '--check').status).toBe(0);
    expect(readFileSync(`${stem}.tsx`, 'utf8')).toBe(OWN);
    expect(readFileSync(path.join(out, 'elements.ts'), 'utf8')).toContain(
      "from './counter.client'",
    );
  });

  it('imports the generated single client when a handwritten ts module has the same basename', async () => {
    const app = await application({
      'filter.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Filter() {',
        '  const [count, setCount] = useState(0);',
        '  return <section className="filter"><button onClick={() => setCount(count + 1)}>Add</button><output>{count}</output></section>;',
        '}',
      ].join('\n'),
    });
    projects.push(app.root);
    mkdirSync(app.out, { recursive: true });
    const handwritten = path.join(app.out, 'filter.client.ts');
    writeFileSync(handwritten, OWN);
    const compiled = compileApp({ appDir: app.appDir, outDir: app.out, srcDir: app.src });

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect([checked.status, checked.stdout + checked.stderr]).toStrictEqual([0, '']);
    expect(readFileSync(handwritten, 'utf8')).toBe(OWN);
    expect(readFileSync(path.join(app.out, 'filter.view.tsx'), 'utf8')).toContain(
      "import Client from './filter.client.tsx';",
    );
  });

  it('checks a previously compiled view before writing any output over a new application file', () => {
    const { src, out, stem } = project();
    const compiled = compileApp({ appDir: path.join(src, 'app'), outDir: out, srcDir: src });
    writeFileSync(`${stem}.tsx`, OWN);

    expect(() => writeOutputs(compiled.outputs, out)).toThrow('compile the application again');
    expect(readFileSync(`${stem}.tsx`, 'utf8')).toBe(OWN);
    expect(existsSync(path.join(out, 'elements.ts'))).toBe(false);
  });

  it('invalidates a cached view when an authored sibling shadows its import and when the name is freed', async () => {
    const { root, out, stem } = project();
    const run = async (): Promise<boolean> => (await compileProject({ projectDir: root })).compiled;
    await run();
    writeFileSync(`${stem}.js`, OWN);

    await expect(run()).resolves.toBe(true);
    expect(existsSync(`${stem}.tsx`)).toBe(false);
    expect(readFileSync(`${stem}.js`, 'utf8')).toBe(OWN);

    rmSync(`${stem}.js`);
    mkdirSync(stem);
    writeFileSync(path.join(stem, 'index.ts'), OWN);

    await expect(run()).resolves.toBe(false);
    expect(readFileSync(path.join(stem, 'index.ts'), 'utf8')).toBe(OWN);

    rmSync(stem, { recursive: true });

    await expect(run()).resolves.toBe(true);
    expect(readFileSync(path.join(out, 'elements.ts'), 'utf8')).toContain(
      "from './counter.view.tsx'",
    );
    await expect(run()).resolves.toBe(false);
  });

  it('replaces a generated view with a directory of generated files and can replace it again', async () => {
    const { root, src, out, stem } = project();
    const build = async (): Promise<void> => {
      await compileProject({ projectDir: root });
    };
    const source = path.join(src, 'counter.reactive.tsx');
    const nested = path.join(src, 'counter.view.tsx', 'subdir', 'nested.reactive.tsx');
    await build();
    mkdirSync(path.dirname(nested), { recursive: true });
    renameSync(source, nested);
    await build();

    expect(existsSync(path.join(out, 'counter.view.tsx/subdir/nested.view.tsx'))).toBe(true);

    renameSync(nested, source);
    await build();

    expect(readFileSync(`${stem}.tsx`, 'utf8')).toContain('<h2>Count</h2>');
    expect((await compileProject({ projectDir: root })).compiled).toBe(false);
  });
});
