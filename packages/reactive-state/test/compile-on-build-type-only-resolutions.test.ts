import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { compileProject, DIGEST_FILE } from '../src/next/compile-on-build.ts';

/**
 * A type-only import runs nothing, so the compile never resolves it as a module; the checker
 * resolves it itself, to read the declared type behind it. A cached compile therefore has to keep
 * which file the checker was given for it, as much as that file's text: a file added that
 * TypeScript takes in the one's place moves the choice with no recorded text changed.
 *
 * What a compile writes of the application is no evidence of it: the closed rules read no declared
 * type, so the route's admission, and every file the compile writes, are the same whichever file
 * declares `Item`, and whatever it declares. What tells it is the compile's record (`DIGEST_FILE`):
 * the file it took for each import of the application's (`resolutions`), and the digest of each
 * file it read (`reads`), each by its path from the application's root. Each test that says the
 * compile runs again asserts that, and where its point is that the new file was read, the record's
 * choice of it and the digest of its text.
 *
 * The compile asks the checker here because `Hello` filters a list by a checkbox, and it asks
 * whether that list is an array (`knownArray`, `filtered-list.ts`): the program it makes holds the
 * application's modules, `label`'s among them. Where it asks the checker of no declared type, it
 * makes no program, and a type-only import is then neither read nor recorded.
 */
const roots: string[] = [];
/** Two texts of the declaration of `Item`, which the record tells apart by their digests. */
const OBJECT = 'export type Item = { title: string; stack?: string };\n';
const ERROR = 'export type Item = Error;\n';
const GREETING = 'export const GREETING = "Hello";\n';

/** The module that imports `Item` as a type alone, and the import, as the record names them. */
const LABEL_FILE = 'src/domain/label.ts';
const ITEM = '@shared/item';

function write(root: string, file: string, text: string): void {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
}

/** `label` reads `.stack` of what `Item` declares, which the checker alone reads the import of. */
const LABEL = [
  "import type { Item } from '@shared/item';",
  "function entries(name: string): [string, Item][] { return [[name, { title: name, stack: 'fixed' }]]; }",
  'export function label(name: string): string {',
  '  return new Map<string, Item>(entries(name)).get(name)?.stack ?? name;',
  '}',
].join('\n');

/**
 * An application whose `label` module imports `Item` as a type alone, through an alias that leads
 * outside the application's root. `files` are the files beside the application, from the root.
 */
function project(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'reactive-type-only-'));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  write(root, 'shared/greeting.ts', GREETING);
  write(
    root,
    'app/tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        jsx: 'react-jsx',
        paths: { '@/*': ['./src/*'], '@shared/*': ['../shared/*'] },
      },
    }),
  );
  write(root, `app/${LABEL_FILE}`, LABEL);
  write(
    root,
    'app/src/components/hello.reactive.tsx',
    [
      'import { useReactiveState } from "@arkorlab/reactive-state";',
      'import { GREETING } from "@shared/greeting";',
      'import { label } from "@/domain/label";',
      'export default function Hello({ name }: { readonly name: string }) {',
      '  const rows = [{ done: false, id: name, title: GREETING + label(name) }];',
      '  const [all] = useReactiveState(rows);',
      '  const [hide, setHide] = useReactiveState(false);',
      '  const visible = hide ? all.filter((row) => !row.done) : all;',
      '  return <section className="rows">',
      '    <label><input type="checkbox" checked={hide} onChange={(event) => setHide(event.currentTarget.checked)} /> Hide done</label>',
      '    <ul>{visible.map((row) => <li key={row.id}>{row.title}</li>)}</ul>',
      '  </section>;',
      '}',
    ].join('\n'),
  );
  write(
    root,
    'app/src/app/[name]/page.tsx',
    [
      'import Hello from "@/components/hello.reactive";',
      'export default async function Page({ params }: { params: Promise<{ name: string }> }) {',
      '  const { name } = await params;',
      '  return <Hello name={name} />;',
      '}',
    ].join('\n'),
  );
  return root;
}

/** What the compile's record keeps of what it read and what it chose. */
interface Recorded {
  readonly reads: Readonly<Record<string, string>>;
  readonly resolutions: readonly {
    readonly kind?: string;
    readonly importer: string;
    readonly specifier: string;
    readonly file: string | null;
  }[];
}

/** The record the last compile of `app` wrote, as its text. */
function recordText(app: string): string {
  return readFileSync(path.join(app, '.reactive', DIGEST_FILE), 'utf8');
}

/** The digest a record keeps of a file read as `text`. */
function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * What the last compile of `app` recorded of `specifier`, written in `importer`: the file it took
 * for it, `null` where it found none, and the digest of the text it read of that file. `importer`
 * and the file are by their paths from the application's root.
 */
function taken(
  app: string,
  importer: string,
  specifier: string,
): { readonly file: string | null | undefined; readonly read: string | undefined } {
  const { reads, resolutions } = JSON.parse(recordText(app)) as Recorded;
  const file = resolutions.find(
    (each) => each.kind === undefined && each.importer === importer && each.specifier === specifier,
  )?.file;
  return { file, read: typeof file === 'string' ? reads[file] : undefined };
}

/** The application `root` holds, compiled, and compiled again to show nothing is left to do. */
async function initial(root: string): Promise<string> {
  const app = path.join(root, 'app');

  await expect(compileProject({ projectDir: app })).resolves.toMatchObject({ compiled: true });
  await expect(compileProject({ projectDir: app })).resolves.toMatchObject({ compiled: false });

  return app;
}

/** The compile after a change: it must run. */
async function recompiled(app: string): Promise<void> {
  await expect(compileProject({ projectDir: app })).resolves.toMatchObject({ compiled: true });
}

describe('type-only imports in a cached compile', () => {
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('recompiles when a higher priority file takes the place of the selected declaration', async () => {
    const root = project({ 'shared/item.tsx': OBJECT });
    const app = await initial(root);

    expect(taken(app, LABEL_FILE, ITEM)).toStrictEqual({
      file: '../shared/item.tsx',
      read: digestOf(OBJECT),
    });

    write(root, 'shared/item.ts', ERROR);
    await recompiled(app);

    expect(taken(app, LABEL_FILE, ITEM)).toStrictEqual({
      file: '../shared/item.ts',
      read: digestOf(ERROR),
    });
    expect((JSON.parse(recordText(app)) as Recorded).reads).not.toHaveProperty(
      '../shared/item.tsx',
    );
    expect(readFileSync(path.join(root, 'shared/item.tsx'), 'utf8')).toBe(OBJECT);
  });

  it('recompiles when the declaration an alias names ahead of the selected file is added', async () => {
    const root = project({ 'shared/item.ts': OBJECT });
    write(
      root,
      'app/tsconfig.json',
      JSON.stringify({
        compilerOptions: {
          jsx: 'react-jsx',
          paths: { '@/*': ['./src/*'], '@shared/*': ['../types/*.d.ts', '../shared/*'] },
        },
      }),
    );
    const app = await initial(root);
    write(root, 'types/item.d.ts', ERROR);
    await recompiled(app);

    const { reads, resolutions } = JSON.parse(recordText(app)) as Recorded;

    expect(resolutions).toContainEqual({
      file: '../types/item.d.ts',
      importer: LABEL_FILE,
      kind: 'types-alias',
      specifier: ITEM,
    });
    expect(reads['../types/item.d.ts']).toBe(digestOf(ERROR));
  });

  it('recompiles when a file is added at an import the checker could not resolve', async () => {
    const root = project({});
    const app = await initial(root);

    expect(taken(app, LABEL_FILE, ITEM)).toStrictEqual({ file: null, read: undefined });

    write(root, 'shared/item.ts', OBJECT);
    await recompiled(app);

    expect(taken(app, LABEL_FILE, ITEM)).toStrictEqual({
      file: '../shared/item.ts',
      read: digestOf(OBJECT),
    });
  });

  it('recompiles when a type read through another declaration is taken from another file', async () => {
    const root = project({
      'shared/item.ts': "import type { Base } from './base';\nexport type Item = Base;\n",
      'shared/base.tsx': OBJECT.replace('Item', 'Base'),
    });
    const app = await initial(root);

    expect(taken(app, '../shared/item.ts', './base')).toStrictEqual({
      file: '../shared/base.tsx',
      read: digestOf(OBJECT.replace('Item', 'Base')),
    });

    write(root, 'shared/base.ts', ERROR.replace('Item', 'Base'));
    await recompiled(app);

    expect(taken(app, '../shared/item.ts', './base')).toStrictEqual({
      file: '../shared/base.ts',
      read: digestOf(ERROR.replace('Item', 'Base')),
    });
  });

  it('recompiles when the file a type-only export of a declaration names is shadowed', async () => {
    const root = project({
      'shared/item.ts': "export type { Item } from './base';\n",
      'shared/base.tsx': OBJECT,
    });
    const app = await initial(root);

    expect(taken(app, '../shared/item.ts', './base')).toStrictEqual({
      file: '../shared/base.tsx',
      read: digestOf(OBJECT),
    });

    write(root, 'shared/base.ts', ERROR);
    await recompiled(app);

    expect(taken(app, '../shared/item.ts', './base')).toStrictEqual({
      file: '../shared/base.ts',
      read: digestOf(ERROR),
    });
  });

  it("recompiles when the file a type's import('…') names is shadowed", async () => {
    const root = project({
      'shared/item.ts': "export type Item = import('./base').Base;\n",
      'shared/base.tsx': OBJECT.replace('Item', 'Base'),
    });
    const app = await initial(root);

    expect(taken(app, '../shared/item.ts', './base')).toStrictEqual({
      file: '../shared/base.tsx',
      read: digestOf(OBJECT.replace('Item', 'Base')),
    });

    write(root, 'shared/base.ts', ERROR.replace('Item', 'Base'));
    await recompiled(app);

    expect(taken(app, '../shared/item.ts', './base')).toStrictEqual({
      file: '../shared/base.ts',
      read: digestOf(ERROR.replace('Item', 'Base')),
    });
  });

  it('keeps the compile when nothing it read or chose has changed', async () => {
    const root = project({ 'shared/item.ts': OBJECT });
    const app = await initial(root);
    const record = recordText(app);

    await expect(compileProject({ projectDir: app })).resolves.toMatchObject({ compiled: false });
    expect(recordText(app)).toBe(record);
  });

  it('keeps the compile when files the checker would take after the selected one appear', async () => {
    const root = project({
      'shared/item.ts': "import type { Base } from './base';\nexport type Item = Base;\n",
      'shared/base.ts': OBJECT.replace('Item', 'Base'),
    });
    const app = await initial(root);
    const record = recordText(app);
    write(root, 'shared/item.tsx', ERROR);
    write(root, 'shared/item/index.ts', ERROR);
    write(root, 'shared/base.tsx', ERROR.replace('Item', 'Base'));
    write(root, 'shared/unrelated.ts', ERROR);

    await expect(compileProject({ projectDir: app })).resolves.toMatchObject({ compiled: false });
    expect(recordText(app)).toBe(record);
  });

  it('recompiles when the selected declaration is edited, as before', async () => {
    const root = project({ 'shared/item.ts': OBJECT });
    const app = await initial(root);

    expect(taken(app, LABEL_FILE, ITEM)).toStrictEqual({
      file: '../shared/item.ts',
      read: digestOf(OBJECT),
    });

    write(root, 'shared/item.ts', ERROR);
    await recompiled(app);

    expect(taken(app, LABEL_FILE, ITEM)).toStrictEqual({
      file: '../shared/item.ts',
      read: digestOf(ERROR),
    });
  });
});
