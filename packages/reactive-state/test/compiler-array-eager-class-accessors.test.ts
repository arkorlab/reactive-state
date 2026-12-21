import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const LOCAL =
  'type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local;';
const SETTER = '{ set(this: Local, value: string) { this[0].viewer = value; } }';
const INSTALL = `Object.defineProperty(local, 'viewer', ${SETTER});`;

/** What `rememberViewer` runs, and whether the board stays shared after it. */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'an unconstructed instance field keeps its initializer deferred',
    called: `${LOCAL} function install() { ${INSTALL} } class Init { installed = install(); } void Init; local.viewer = id;`,
    shared: true,
  },
  {
    name: 'an unconstructed class keeps its constructor body deferred',
    called: `${LOCAL} function install() { ${INSTALL} } class Init { constructor() { install(); } } void Init; local.viewer = id;`,
    shared: true,
  },
  {
    name: 'a static method declaration does not call its installer',
    called: `${LOCAL} function install() { ${INSTALL} } class Init { static run() { install(); } } void Init; local.viewer = id;`,
    shared: true,
  },
  {
    name: 'an unread static getter does not execute its body',
    called: `${LOCAL} function install() { ${INSTALL} } class Init { static get installed() { install(); return 0; } } void Init; local.viewer = id;`,
    shared: true,
  },
  {
    name: 'a static block installs a readonly setter without changing the import',
    called: `${LOCAL} function install() { Object.defineProperty(local, 'viewer', { set(this: Local, _value: string) { void this[0].viewer; } }); } class Init { static { install(); } } void Init; local.viewer = id;`,
    shared: true,
  },
  {
    name: 'a static block changes only a fresh unrelated array element',
    called: `${LOCAL} function install() { const actual = [{ viewer: '' }] as Local; Object.defineProperty(actual, 'viewer', ${SETTER}); actual.viewer = id; } class Init { static { install(); } } void Init; local.viewer = id;`,
    shared: true,
  },
  {
    name: 'a literal false branch leaves its class definition unevaluated',
    called: `${LOCAL} function install() { ${INSTALL} } if (false) { class Init { static { install(); } } void Init; } local.viewer = id;`,
    shared: true,
  },
  {
    name: 'a class evaluated after dispatch installs its setter too late',
    called: `${LOCAL} function install() { ${INSTALL} } local.viewer = id; class Init { static { install(); } } void Init;`,
    shared: true,
  },
  {
    name: 'a static block installer after its dispatch remains too late',
    called: `${LOCAL} function install() { ${INSTALL} } class Init { static { local.viewer = id; install(); } } void Init;`,
    shared: true,
  },
  {
    name: 'an eager class keeps an uninvoked static arrow value deferred',
    called: `${LOCAL} function install() { ${INSTALL} } class Init { static ready = () => install(); } void Init; local.viewer = id;`,
    shared: true,
  },
  {
    name: 'an eager class keeps an unconstructed function heritage body deferred',
    called: `${LOCAL} function install() { ${INSTALL} } class Init extends ((function Base() { install(); }) as unknown as new () => { viewer?: string }) {} void Init; local.viewer = id;`,
    shared: true,
  },
];

/** Installing a descriptor is separate from the later operation that invokes its setter. */
describe('eager class initialization retains array accessor writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['ARRAY_EAGER_CLASS_ACCESSOR_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'viewer-box.ts': "export function box() {} box.viewer = '';",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        `export function rememberViewer(id: string) { ${row.called} }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        `export function GET() { rememberViewer('private'); return new Response(); }`,
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = ['viewer-box.ts', 'viewer-store.ts', 'app/api/remember/route.ts'].map((file) =>
      path.join(app.src, file),
    );
    const layout = path.join(app.src, 'app/boards/layout.tsx');
    using checker = openTypeScript(app.root);
    using program = checker.createProgram([...files, layout], {
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      noPropertyAccessFromIndexSignature: true,
      noUncheckedIndexedAccess: true,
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

    const nativeSource = `function box() {} box.viewer = ''; function rememberViewer(id: string) { ${row.called} } const before = box.viewer; rememberViewer('private'); console.log(JSON.stringify({ before, after: box.viewer }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: string;
      readonly after: string;
    };

    expect(witnessed).toStrictEqual({ before: '', after: row.shared ? '' : 'private' });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      shared: board?.shared,
      private: board?.private,
      expectedShared: row.shared,
    });

    expect(board?.shared).toBe(row.shared);
    expect(board?.private?.includes('writes between calls') ?? false).toBe(!row.shared);
  });
});
