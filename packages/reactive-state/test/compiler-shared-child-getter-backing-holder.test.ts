import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly body: string;
  readonly producer?: string;
  readonly field?: 'bytes';
  readonly changed: boolean;
  readonly priorPrivate?: boolean;
  readonly expectedPrivate?: boolean;
  readonly conservativePrivate?: boolean;
}

/** Source-selected getter results and native backing-memory views retain original imported holders. */
const CASES: readonly Case[] = [
  {
    name: 'reported-selected-getter-retains-imported-holder',
    body: 'const selected = { get current() { return holder; } }; selected.current.current = id;',
    changed: true,
  },
  {
    name: 'constant-selected-getter-receiver-alias-retains-holder',
    body: 'const original = { get current() { return holder; } }; const selected = original; selected.current.current = id;',
    changed: true,
  },
  {
    name: 'computed-source-getter-key-retains-holder',
    body: "const key = 'current'; const selected = { get [key]() { return holder; } }; selected[key].current = id;",
    changed: true,
  },
  {
    name: 'source-getter-helper-answer-retains-holder',
    body: 'function chosen() { return holder; } const selected = { get current() { return chosen(); } }; selected.current.current = id;',
    changed: true,
  },
  {
    name: 'reported-typed-array-buffer-view-mutates-original-bytes',
    body: 'new Uint8Array(holder.bytes.buffer).fill(id.length);',
    field: 'bytes',
    changed: true,
  },
  {
    name: 'reported-data-view-buffer-view-mutates-original-bytes',
    body: 'new DataView(holder.bytes.buffer).setUint8(0, id.length);',
    field: 'bytes',
    changed: true,
  },
  {
    name: 'constant-typed-view-constructor-alias-retains-buffer',
    body: 'const View = Uint8Array; new View(holder.bytes.buffer).fill(id.length);',
    field: 'bytes',
    changed: true,
  },
  {
    name: 'constant-buffer-input-alias-retains-original-bytes',
    body: 'const buffer = holder.bytes.buffer; new DataView(buffer).setUint8(0, id.length);',
    field: 'bytes',
    changed: true,
  },
];

describe('selected getters and backing views retain imported holder writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['GETTER_BACKING_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.expectedPrivate ?? row.changed;
    const modules: readonly (readonly [string, string])[] = [
      [
        'viewer-holder.ts',
        "export function holder() {} holder.current = ''; holder.bytes = new Uint8Array([1, 2]);",
      ],
      ...(row.producer === undefined
        ? []
        : [
            [
              'receiver-holder.ts',
              ["import { holder } from '@/viewer-holder';", row.producer].join('\n'),
            ] as const,
          ]),
      [
        'viewer-store.ts',
        [
          "import { holder } from '@/viewer-holder';",
          ...(row.producer === undefined ? [] : ["import { target } from '@/receiver-holder';"]),
          `export async function rememberViewer(id: string) { ${row.body} }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export async function GET() { await rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { holder } from '@/viewer-holder';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={holder.current} data-byte={holder.bytes[0]}>{children}</section>;',
        '}',
      ].join('\n'),
      'components/current-viewer.reactive.tsx': [
        "import { holder } from '@/viewer-holder';",
        'export default function CurrentViewer() { return <span>{holder.current}:{holder.bytes[0]}</span>; }',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
      'components/current-viewer.reactive.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files
      .flatMap((file) => {
        const syntactic = program.getSyntacticDiagnostics(file);
        return [...syntactic, ...program.getSemanticDiagnostics(file)];
      })
      .map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const sources = ${JSON.stringify(modules)};`,
        'const urls = new Map();',
        'for (const [name, original] of sources) {',
        '  let source = original;',
        '  for (const [specifier, url] of urls) {',
        '    source = source.replaceAll(JSON.stringify(specifier), JSON.stringify(url));',
        '    source = source.replaceAll(String.fromCharCode(39) + specifier + String.fromCharCode(39), JSON.stringify(url));',
        '  }',
        "  const text = stripTypeScriptTypes(source, { mode: 'strip' });",
        "  urls.set('@/' + name.slice(0, -3), 'data:text/javascript;base64,' + Buffer.from(text).toString('base64'));",
        '}',
        "const { holder } = await import(urls.get('@/viewer-holder'));",
        "const { rememberViewer } = await import(urls.get('@/viewer-store'));",
        'const before = { current: holder.current, byte: holder.bytes[0] };',
        "await rememberViewer('private');",
        'const after = { current: holder.current, byte: holder.bytes[0] };',
        'console.log(JSON.stringify({ before, after }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({
      before: { current: '', byte: 1 },
      after: {
        current: row.field !== 'bytes' && row.changed ? 'private' : '',
        byte: row.field === 'bytes' && row.changed ? 7 : 1,
      },
    });

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/current-viewer'];
    observations.push({
      name: row.name,
      diagnostics,
      native: witnessed,
      board,
      child,
      refusals: compiled.refusals,
      expectedPrivate,
      nativeChanged: row.changed,
      conservativePrivate: row.conservativePrivate ?? false,
      priorPrivate: row.priorPrivate ?? false,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes: /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
    expect({
      shareable: child?.shareable,
      hasReason: typeof child?.unshared === 'string' && child.unshared.length > 0,
    }).toStrictEqual({ shareable: !expectedPrivate, hasReason: expectedPrivate });
  });
});
