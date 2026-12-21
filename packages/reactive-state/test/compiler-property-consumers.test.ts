import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { compileApp } from '../src/compiler/index.ts';
import type { Manifest } from '../src/compiler/manifest.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';
import { compileProject } from '../src/next/compile-on-build.ts';

const labelSource = (field: string) =>
  `export function label(record: { title: string; details: string }) { return record.${field}; }`;

function emitted(api: ReturnType<typeof openTypeScript>, src: string) {
  const outDir = path.join(path.dirname(src), '.reactive');
  const result = compileApp({
    appDir: path.join(src, 'app'),
    srcDir: src,
    outDir,
    api,
    share: false,
  });
  if (result.manifest === undefined) throw new Error(result.refusals.map(String).join('\n'));
  return {
    authority: result.outputs.get(path.join(outDir, 'authority.mts')),
    elements: result.outputs.get(path.join(outDir, 'elements.ts')),
    manifest: result.manifest,
  };
}

describe('property reads in the generated authority and host', () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map(async (root) => rm(root, { recursive: true })));
  });

  async function project() {
    const root = await mkdtemp(path.join(tmpdir(), 'reactive-property-build-'));
    roots.push(root);
    const src = path.join(root, 'src');
    const out = path.join(root, '.reactive');
    await mkdir(path.join(src, 'app'), { recursive: true });
    await writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { jsx: 'react-jsx', paths: { '@/*': ['./src/*'] } } }),
    );
    await writeFile(
      path.join(src, 'root.reactive.tsx'),
      [
        "import Card from '@/card';",
        'export default function Root({ record }: { record: { title: string; details: string } }) {',
        '  return <Card record={record} />;',
        '}',
      ].join('\n'),
    );
    await writeFile(
      path.join(src, 'card.tsx'),
      [
        "'use client';",
        "import { label } from './label';",
        'export default function Card({ record }: { record: { title: string; details: string } }) {',
        '  return <p>{label(record)}</p>;',
        '}',
      ].join('\n'),
    );
    const helper = path.join(src, 'label.ts');
    await writeFile(helper, labelSource('title'));
    async function build() {
      const { compiled } = await compileProject(
        { projectDir: root, share: false },
        { projectDir: root, customBrowserImports: true },
      );
      const [authority, elements, manifest = ''] = await Promise.all(
        ['authority.mts', 'elements.ts', 'manifest.json'].map(async (file) =>
          readFile(path.join(out, file), 'utf8'),
        ),
      );
      return { compiled, authority, elements, manifest: JSON.parse(manifest) as Manifest };
    }
    return { root, build, helper, src };
  }

  it('requires the explicit generated client when its ordinary registration can be shadowed', async () => {
    const { root, src, build } = await project();
    await writeFile(
      path.join(src, 'edit.reactive.tsx'),
      [
        "import { useState } from 'react';",
        'export default function Edit({ record }: { record: { title: string } }) {',
        '  const [open, setOpen] = useState(false);',
        '  return <button onClick={() => { setOpen(!open); window.alert(record.title); }}>{String(open)}</button>;',
        '}',
      ].join('\n'),
    );
    const { elements, authority } = await build();

    expect(authority).toContain('"edit": { "record": [["title"]] }');
    expect(elements).toMatch(/import state\$edit from ['"]\.\/edit\.client\.tsx['"]/u);
    expect(elements).toMatch(
      /registerProjectedElements\(elements, \{ clients: \{\s*"edit": state\$edit,/u,
    );

    await writeFile(path.join(root, '.reactive', 'edit.client.ts'), 'export default () => null;');
    const shadowed = await build();

    expect(shadowed.authority).not.toContain('"edit": { "record":');
    expect(shadowed.authority).toContain('"@/card#default": { "record":');
    expect(shadowed.compiled).toBe(true);
  });

  it('tracks the registered module, its imported helper and ambiguous lookups across warm builds', async () => {
    const { build, helper, src } = await project();
    const first = await build();

    expect(first).toMatchObject({
      compiled: true,
      authority: expect.stringContaining('"@/card#default": { "record": [["title"]] }'),
      elements: expect.stringContaining('registerProjectedElements(elements,'),
      manifest: {
        propertyImports: {
          files: ['.reactive/elements.ts', 'src/card.tsx', 'src/label.ts'],
          requests: ['./label', '@/card'],
        },
      },
    });

    await expect(build()).resolves.toMatchObject({ compiled: false });

    await writeFile(helper, labelSource('details'));
    const edited = await build();

    expect(edited).toMatchObject({
      compiled: true,
      authority: expect.stringContaining('"@/card#default": { "record": [["details"]] }'),
    });
    expect(edited.manifest.buildId).not.toBe(first.manifest.buildId);

    const shadow = path.join(src, 'label.js');
    await writeFile(shadow, 'export const label = JSON.stringify;');
    const ambiguous = await build();

    expect(ambiguous).toMatchObject({
      compiled: true,
      authority: expect.not.stringContaining('propertyReads'),
      elements: expect.not.stringContaining('registerProjectedElements'),
    });
    expect(ambiguous.manifest.propertyImports).toBeUndefined();
    await expect(build()).resolves.toMatchObject({ compiled: false });

    await rm(shadow);

    await expect(build()).resolves.toMatchObject({ compiled: true, authority: edited.authority });
  });

  it('rechecks candidates when Babel appears or disappears under a platform adapter', async () => {
    const { build, root } = await project();
    const first = await build();
    const babel = path.join(root, '.babelrc');
    await writeFile(babel, '{}');
    const changed = await build();

    expect(first.manifest.propertyImports).toBeDefined();
    expect(changed.compiled).toBe(true);
    expect(changed.manifest.propertyImports).toBeUndefined();
    await expect(build()).resolves.toMatchObject({ compiled: false });

    await rm(babel);

    await expect(build()).resolves.toMatchObject({ compiled: true, authority: first.authority });
  });

  it.each(['card.tsx', 'label.tsx'])(
    'retains the complete prop when %s selects another JSX runtime',
    async (file) => {
      const { helper, src } = await project();
      using api = openTypeScript();
      const card = [
        "'use client';",
        "import { Label } from './label';",
        'type Row = { title: string; color: string };',
        'export default function Card({ record }: { record: Row }) {',
        '  return <Label css={record} title={record.title} />;',
        '}',
      ].join('\n');
      const label = [
        'type Props = { css: { color: string }; title: string };',
        'function Badge({ title }: Props) { return <span>{title}</span>; }',
        'export function Label({ css, title }: Props) { return <Badge css={css} title={title} />; }',
      ].join('\n');
      await rm(helper);
      await writeFile(path.join(src, 'card.tsx'), card);
      await writeFile(path.join(src, 'label.tsx'), label);
      const ordinary = emitted(api, src);
      const target = path.join(src, file);
      const original = await readFile(target, 'utf8');
      await writeFile(target, `/** @jsxImportSource @emotion/react */\n${original}`);
      const styled = emitted(api, src);

      expect(ordinary.authority).toContain('"@/card#default": { "record": [["title"]] }');
      expect(styled).toMatchObject({
        authority: expect.not.stringContaining('propertyReads'),
        elements: expect.not.stringContaining('registerProjectedElements'),
      });
      expect(styled.manifest.propertyImports).toBeUndefined();
    },
  );

  it.each(['react/jsx-runtime', 'react/jsx-dev-runtime'])(
    'retains full props when the TypeScript paths redirect %s',
    async (specifier) => {
      const { root, src } = await project();
      using api = openTypeScript();
      const ordinary = emitted(api, src);
      await writeFile(path.join(src, 'factory.ts'), 'export const jsx = () => null;');
      await writeFile(
        path.join(root, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            jsx: 'react-jsx',
            paths: { '@/*': ['./src/*'], [specifier]: ['./src/factory.ts'] },
          },
        }),
      );
      const redirected = emitted(api, src);

      expect(ordinary.manifest.propertyImports).toBeDefined();
      expect(redirected.manifest.propertyImports).toBeUndefined();
    },
  );
});
