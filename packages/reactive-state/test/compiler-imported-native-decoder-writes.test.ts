import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Imported native decode methods can retain an incomplete sequence in their actual receiver. */
interface Case {
  readonly name: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly barrel?: string;
  readonly called: string;
  readonly shown?: string;
  readonly changed: boolean;
  readonly shared?: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'an imported decoder call preserves receiver bytes read by the same alias',
    called: 'decode.call(box.decoder, new Uint8Array([0xc2]), { stream: true })',
    shown: 'decode.call(box.decoder, new Uint8Array([0xa2]))',
    changed: true,
  },
  {
    name: 'an imported decoder apply retains its actual receiver',
    called: 'decode.apply(box.decoder, [new Uint8Array([0xc2]), { stream: true }])',
    changed: true,
  },
  {
    name: 'a renamed decoder import retains its reflected receiver',
    imports: "import { decode as read } from '@/native-helper';",
    called: 'Reflect.apply(read, box.decoder, [new Uint8Array([0xc2]), { stream: true }])',
    changed: true,
  },
  {
    name: 'a namespace decoder import retains its invoked binding receiver',
    imports: "import * as native from '@/native-helper';",
    called:
      'const read = native.decode.bind(box.decoder); read(new Uint8Array([0xc2]), { stream: true })',
    changed: true,
  },
  {
    name: 'an explicit decoder reexport retains the streamed receiver',
    barrel: "export { decode } from '@/native-helper';",
    imports: "import { decode } from '@/native-barrel';",
    called: 'decode.call(box.decoder, new Uint8Array([0xc2]), { stream: true })',
    changed: true,
  },
  {
    name: 'a decoder binding retains bytes captured before its invocation',
    called:
      'const read = decode.bind(box.decoder, new Uint8Array([0xc2]), { stream: true }); read()',
    changed: true,
  },
  {
    name: 'a whole borrowed imported decode remains explicitly conservative private',
    called: 'decode.call(box.decoder, new Uint8Array([0xc2]), { stream: false })',
    changed: false,
    shared: false,
  },
];

/** Native witnesses use real isolated modules so producer scopes and decoder identity are retained. */
describe('imported decoder aliases retain receiver state', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_NATIVE_DECODER_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder =
      'export function box() {} box.decoder = new TextDecoder(); box.encoder = new TextEncoder();';
    const helper = row.helper ?? 'export const decode = TextDecoder.prototype.decode;';
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      ['native-helper.ts', helper],
      ...(row.barrel === undefined ? [] : [['native-barrel.ts', row.barrel] as const]),
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { decode } from '@/native-helper';",
          `export async function rememberViewer(_id: string): Promise<void> { ${row.called}; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export async function GET() { await rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET(): Response { return new Response(null, { status: 404 }); }',
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        row.imports ?? "import { decode } from '@/native-helper';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-decoded={SHOWN}>{children}</section>;'.replaceAll(
          'SHOWN',
          () => row.shown ?? 'box.decoder.encoding',
        ),
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
    ].map((file) => path.join(app.src, file));
    using api = openTypeScript(app.root);
    using program = api.createProgram(files, {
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
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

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
        "const { box } = await import(urls.get('@/viewer-box'));",
        "const { rememberViewer } = await import(urls.get('@/viewer-store'));",
        'const before = TextDecoder.prototype.decode.call(box.decoder, new Uint8Array([0xa2]));',
        "await rememberViewer('private');",
        'const after = TextDecoder.prototype.decode.call(box.decoder, new Uint8Array([0xa2]));',
        'console.log(JSON.stringify({ before, after }));',
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: string;
      readonly after: string;
    };

    expect(witnessed.before).toBe('\u{FFFD}');
    expect(witnessed.after).toBe(row.changed ? '\u{A2}' : '\u{FFFD}');

    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    const shared = row.shared ?? !row.changed;
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      refusals: compiled.refusals,
      board,
      expectedNativeChange: row.changed,
      expectedShared: shared,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(board).toBeDefined();
    expect(board?.shared).toBe(shared);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(!shared);
  });
});
