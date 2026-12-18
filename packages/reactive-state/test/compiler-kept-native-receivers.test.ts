import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A list of objects a module keeps, and what a page renders of it. */
const LIST =
  "interface Entry { current: string } const list: Entry[] = [{ current: '' }, { current: '' }];";
const LIST_SHOWN = "export function shown() { return list.map((each) => each.current).join(','); }";
/** A test each element of the kept list meets. */
const BLANK = "(each: Entry) => each.current === ''";
/** The holder of a module's own function that writes through `write`, beside the kept list. */
const writing = (write: string): string =>
  `${LIST} export async function consume() { ${write} } ${LIST_SHOWN}`;

/** What the holder module keeps and changes, and whether the board stays shared. */
interface Case {
  readonly name: string;
  readonly holder: string;
  /** What the native witness reads of the module, where it is not `shown()`. */
  readonly peek?: string;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  // An element a native method of a list the module keeps selects, written by the module's own
  // function, through a name it gives one too, and an element a loop gives (`kept-roots.ts`);
  // then what was refused before, and lists and objects made anew.
  {
    name: 'a kept list element find gives',
    holder: writing(`list.find(${BLANK})!.current = 'viewer';`),
    shared: false,
  },
  {
    name: 'a kept list element findLast gives',
    holder: writing(`list.findLast(${BLANK})!.current = 'viewer';`),
    shared: false,
  },
  {
    name: 'a kept list element at gives',
    holder: writing("list.at(0)!.current = 'viewer';"),
    shared: false,
  },
  {
    name: 'a kept list element filter keeps',
    holder: writing(`list.filter(${BLANK})[0]!.current = 'viewer';`),
    shared: false,
  },
  {
    name: 'a kept list element slice keeps',
    holder: writing("list.slice(1)[0]!.current = 'viewer';"),
    shared: false,
  },
  {
    name: 'a kept member list element find',
    holder: `interface Entry { current: string } const box = { list: [{ current: '' }] as Entry[] }; export async function consume() { box.list.find(${BLANK})!.current = 'viewer'; } export function shown() { return box.list[0]!.current; }`,
    shared: false,
  },
  {
    name: 'a kept list element found, named',
    holder: writing(`const found = list.find(${BLANK}); if (found) found.current = 'viewer';`),
    shared: false,
  },
  {
    name: 'a kept list element named by index',
    holder: writing("const first = list[0]!; first.current = 'viewer';"),
    shared: false,
  },
  {
    name: 'a kept member named',
    holder: `interface Entry { current: string } const box = { inner: { current: '' } as Entry }; export async function consume() { const inner = box.inner; inner.current = 'viewer'; } export function shown() { return box.inner.current; }`,
    shared: false,
  },
  {
    name: 'a kept record value by loop',
    holder: `interface Entry { current: string } const table: Record<string, Entry> = { first: { current: '' } }; export async function consume() { for (const each of Object.values(table)) each.current = 'viewer'; } export function shown() { return table['first']!.current; }`,
    shared: false,
  },
  {
    name: 'a kept list element by loop assign',
    holder: writing("for (const each of list) Object.assign(each, { current: 'viewer' });"),
    shared: false,
  },
  {
    name: 'a kept list copy element named',
    holder: writing("const copy = list.slice(); copy[0]!.current = 'viewer';"),
    shared: false,
  },
  {
    name: 'a kept list element named twice',
    holder: writing(
      `const found = list.find(${BLANK}); const again = found; if (again) again.current = 'viewer';`,
    ),
    shared: false,
  },
  {
    name: 'a kept list loop draft maybe',
    holder: writing(
      "for (let each of list) { if (each.current === 'x') each = { ...each }; each.current = 'viewer'; }",
    ),
    shared: false,
  },
  {
    name: 'a kept record value by key text',
    holder: `interface Entry { current: string } const table: Record<string, Entry> = { first: { current: '' } }; export async function consume() { for (const each of Object['values'](table)) each.current = 'viewer'; } export function shown() { return table['first']!.current; }`,
    shared: false,
  },
  {
    name: 'a kept list loop draft nested',
    holder: `interface Entry { inner: { current: string } } const list: Entry[] = [{ inner: { current: '' } }]; export async function consume() { for (let each of list) { each = { ...each }; each.inner.current = 'viewer'; } } export function shown() { return list.map((each) => each.inner.current).join(','); }`,
    shared: false,
  },
  {
    name: 'a kept list loop draft hoisted',
    holder: writing(
      "for (let each of list) { mark(); each = { ...each }; function mark() { each.current = 'viewer'; } }",
    ),
    shared: false,
  },
  {
    name: 'a kept list element by index',
    holder: writing("list[0]!.current = 'viewer';"),
    shared: false,
  },
  {
    name: 'a kept list element by loop',
    holder: writing("for (const each of list) each.current = 'viewer';"),
    shared: false,
  },
  {
    name: 'a fresh list element find gives',
    holder: writing(
      `const local: Entry[] = [{ current: '' }]; local.find(${BLANK})!.current = 'viewer';`,
    ),
    shared: true,
  },
  {
    name: 'a mapped list element find gives',
    holder: writing(`list.map((): Entry => ({ current: '' })).find(${BLANK})!.current = 'viewer';`),
    shared: true,
  },
  {
    name: 'a kept list element find reads',
    holder: writing(`void list.find(${BLANK})!.current;`),
    shared: true,
  },
  {
    name: 'a fresh list element by loop',
    holder: writing(
      "for (const each of [{ current: '' }] as Entry[]) each.current = 'viewer'; void list;",
    ),
    shared: true,
  },
  {
    name: 'a mapped list element by loop',
    holder: writing(
      "for (const each of list.map((): Entry => ({ current: '' }))) each.current = 'viewer';",
    ),
    shared: true,
  },
  {
    name: 'a kept member copy named',
    holder: `interface Entry { current: string } const box = { inner: { current: '' } as Entry }; export async function consume() { const copy = { ...box.inner }; copy.current = 'viewer'; } export function shown() { return box.inner.current; }`,
    shared: true,
  },
  {
    name: 'a kept list loop name rebound',
    holder: writing("for (let each of list) { each = { current: 'viewer' }; void each; }"),
    shared: true,
  },
  {
    name: 'a kept list found name rebound',
    holder: writing(`let found = list.find(${BLANK}); found = { current: 'viewer' }; void found;`),
    shared: true,
  },
  {
    name: 'a kept list copy named pushed into',
    holder: writing("const copy = list.slice(); copy.push({ current: 'viewer' });"),
    shared: true,
  },
  {
    name: 'a kept list copy filter pushed into',
    holder: writing(`list.filter(${BLANK}).push({ current: 'viewer' });`),
    shared: true,
  },
];

describe('native receivers a module keeps and its own function changes', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'viewer-box.ts': row.holder,
      'viewer-store.ts': [
        "'use server';",
        "import { consume } from '@/viewer-box';",
        'export async function rememberViewer(): Promise<void> { await consume(); }',
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export async function GET() { await rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { shown } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-shown={shown()}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = ['viewer-box.ts', 'viewer-store.ts', 'app/api/remember/route.ts'].map((file) =>
      path.join(app.src, file),
    );
    const layout = path.join(app.src, 'app/boards/layout.tsx');
    using api = openTypeScript(app.root);
    using program = api.createProgram([...files, layout], {
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.asynciterable.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });
    diagnostics.push(...program.getSyntacticDiagnostics(layout));

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    // The module starts twice: once for what `shown` reads untouched, once before `consume` runs —
    // a decode reads and flushes what a decoder keeps, so one instance cannot show both.
    const peek = 'peek' in row ? row.peek : 'shown()';
    const made = `function made() { ${row.holder.replaceAll('export ', '')} return { consume, peek: () => ${peek} }; }`;
    const nativeSource = `${made} const before = made().peek(); const kept = made(); await kept.consume(); console.log(JSON.stringify({ changed: kept.peek() !== before }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);
    expect(JSON.parse(native.stdout.trim())).toStrictEqual({ changed: !row.shared });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board?.shared).toBe(row.shared);
    expect(board?.private?.includes('writes between calls') ?? false).toBe(!row.shared);
  });
});
