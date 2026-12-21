import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { ModuleDetectionKind } from 'typescript/proto';
import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly finding: number;
  readonly name: string;
  readonly holder: string;
  readonly body: string;
  readonly read: string;
  readonly before: string | number | boolean;
  readonly after: string | number | boolean;
  readonly returned: boolean;
  readonly commonjs: boolean;
  readonly publication?: string;
  readonly mutation: boolean;
  readonly role: string;
}

const CHILDREN_SLOT = '{children}';

/** Current-source safety probes; native-quiet controls are observed without an admission promise. */
const CASES: readonly Case[] = [
  {
    finding: 4_371_083_215,
    name: 'text-encoder-readable-locks-retained-sink',
    holder: 'export function box() {} box.sink = new WritableStream<unknown>();',
    body: 'const controller = new AbortController(); const source = new TextEncoderStream().readable; const done = source.pipeTo(box.sink, { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;',
    read: 'box.sink.locked',
    before: false,
    after: false,
    returned: true,
    commonjs: false,
    mutation: true,
    role: 'reported-program',
  },
  {
    finding: 4_371_083_215,
    name: 'text-decoder-readable-locks-retained-sink',
    holder: 'export function box() {} box.sink = new WritableStream<unknown>();',
    body: 'const controller = new AbortController(); const source = new TextDecoderStream().readable; const done = source.pipeTo(box.sink, { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;',
    read: 'box.sink.locked',
    before: false,
    after: false,
    returned: true,
    commonjs: false,
    mutation: true,
    role: 'reported-program',
  },
  {
    finding: 4_371_083_215,
    name: 'transform-readable-existing-pin',
    holder: 'export function box() {} box.sink = new WritableStream<unknown>();',
    body: 'const controller = new AbortController(); const source = new TransformStream<unknown, unknown>().readable; const done = source.pipeTo(box.sink, { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;',
    read: 'box.sink.locked',
    before: false,
    after: false,
    returned: true,
    commonjs: false,
    mutation: true,
    role: 'existing-owner-control',
  },
  {
    finding: 4_371_083_215,
    name: 'fresh-codec-pipe-destination-control',
    holder: 'export function box() {} box.sink = new WritableStream<unknown>();',
    body: 'const controller = new AbortController(); const source = new TextEncoderStream().readable; const done = source.pipeTo(new WritableStream<unknown>(), { signal: controller.signal }); const during = box.sink.locked; controller.abort(); await done.catch(() => undefined); return during;',
    read: 'box.sink.locked',
    before: false,
    after: false,
    returned: false,
    commonjs: false,
    mutation: false,
    role: 'native-quiet-control',
  },
  {
    finding: 4_371_083_218,
    name: 'set-spread-transfer-detaches-retained-buffer',
    holder: 'export function box() {} box.buffer = new ArrayBuffer(8);',
    body: 'structuredClone({}, { transfer: [...new Set([box.buffer])] }); return false;',
    read: 'box.buffer.byteLength',
    before: 8,
    after: 0,
    returned: false,
    commonjs: false,
    mutation: true,
    role: 'reported-program',
  },
  {
    finding: 4_371_083_218,
    name: 'array-transfer-existing-pin',
    holder: 'export function box() {} box.buffer = new ArrayBuffer(8);',
    body: 'structuredClone({}, { transfer: [box.buffer] }); return false;',
    read: 'box.buffer.byteLength',
    before: 8,
    after: 0,
    returned: false,
    commonjs: false,
    mutation: true,
    role: 'existing-owner-control',
  },
  {
    finding: 4_371_083_218,
    name: 'fresh-set-transfer-control',
    holder: 'export function box() {} box.buffer = new ArrayBuffer(8);',
    body: 'structuredClone({}, { transfer: [...new Set([new ArrayBuffer(8)])] }); return false;',
    read: 'box.buffer.byteLength',
    before: 8,
    after: 8,
    returned: false,
    commonjs: false,
    mutation: false,
    role: 'native-quiet-control',
  },
  {
    finding: 4_371_083_219,
    name: 'native-publisher-readonly-control',
    holder: "export function box() {} box.viewer = '';",
    body: 'void holder.box.viewer; return false;',
    read: 'box.viewer',
    before: '',
    after: '',
    returned: false,
    commonjs: true,
    mutation: false,
    role: 'native-quiet-control',
    publication: 'const assign = Object.assign; assign(exports, { box });',
  },
  {
    finding: 4_391_261_180,
    name: 'reported-reflected-transform-readable-locks-retained-sink',
    holder: 'export function box() {} box.sink = new WritableStream<unknown>();',
    body: 'void Reflect.construct(TransformStream, []).readable.pipeTo(box.sink); return box.sink.locked;',
    read: 'box.sink.locked',
    before: false,
    after: true,
    returned: true,
    commonjs: false,
    mutation: true,
    role: 'reported-original-unawaited-pipe',
  },
  {
    finding: 4_391_261_180,
    name: 'source-review-reflected-readable-locks-retained-sink',
    holder: 'export function box() {} box.sink = new WritableStream<unknown>();',
    body: 'void Reflect.construct(ReadableStream, []).pipeTo(box.sink); return box.sink.locked;',
    read: 'box.sink.locked',
    before: false,
    after: true,
    returned: true,
    commonjs: false,
    mutation: true,
    role: 'source-review-adjacent-reflected-readable-prediction',
  },
  {
    finding: 4_391_261_180,
    name: 'reflected-readable-newtarget-inherited-pipe-setter-keeps-native',
    holder: 'export function box() {} box.sink = new WritableStream<unknown>();',
    body: 'function Target() {} Target.prototype = Object.create(ReadableStream.prototype, { pipeTo: { get() { return ReadableStream.prototype.pipeTo; }, set(_value: unknown) {} } }); const source = Reflect.construct(ReadableStream, [], Target) as ReadableStream<unknown>; source.pipeTo = () => Promise.resolve(); source.pipeTo(box.sink); return box.sink.locked;',
    read: 'box.sink.locked',
    before: false,
    after: true,
    returned: true,
    commonjs: false,
    mutation: true,
    role: 'candidate-negative-qualification-interceptor-native-prediction',
  },
  {
    finding: 4_391_261_180,
    name: 'reflected-readable-ordinary-own-pipe-replacement-quiet',
    holder: 'export function box() {} box.sink = new WritableStream<unknown>();',
    body: 'const source = Reflect.construct(ReadableStream, []) as ReadableStream<unknown>; source.pipeTo = () => Promise.resolve(); source.pipeTo(box.sink); return box.sink.locked;',
    read: 'box.sink.locked',
    before: false,
    after: false,
    returned: false,
    commonjs: false,
    mutation: false,
    role: 'candidate-ordinary-own-replacement-native-quiet-control',
  },
];

/** The exact original conditional privacy assertions remain separate from test case control flow. */
function expectMutationPrivacy(
  row: Case,
  board: { readonly shared?: boolean } | undefined,
  child: { readonly shareable?: boolean } | undefined,
): void {
  expect(row.mutation ? board?.shared : false).toBe(false);
  expect(row.mutation ? child?.shareable : false).toBe(false);
}

describe('current safety of four historical compiler reports', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['HISTORICAL_CURRENT_CHILD_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$finding $name', async (row) => {
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', row.holder],
      ...(row.commonjs
        ? ([
            [
              'viewer-holder.ts',
              `const { box } = require('@/viewer-box'); ${row.publication ?? ''}`,
            ],
          ] as const)
        : []),
      [
        'viewer-store.ts',
        [
          row.commonjs
            ? "const holder = require('@/viewer-holder');"
            : "import { box } from '@/viewer-box';",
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
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        `  return <section data-value={${row.read}}>${CHILDREN_SLOT}</section>;`,
        '}',
      ].join('\n'),
      'components/viewer-value.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        `export default function ViewerValue() { return <span>{${row.read}}</span>; }`,
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
      'components/viewer-value.reactive.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleDetection: ModuleDetectionKind.Force,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: ['node'],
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
        `const commonjs = ${JSON.stringify(row.commonjs)};`,
        'const urls = new Map();',
        'const loaded = new Map();',
        'const require = (specifier) => {',
        '  if (!loaded.has(specifier)) throw new Error("Unknown original fixture dependency: " + specifier);',
        '  return loaded.get(specifier);',
        '};',
        'globalThis.require = require;',
        'for (const [name, original] of sources) {',
        '  let source = original;',
        '  for (const [specifier, url] of urls) {',
        '    source = source.replaceAll(JSON.stringify(specifier), JSON.stringify(url));',
        '    source = source.replaceAll(String.fromCharCode(39) + specifier + String.fromCharCode(39), JSON.stringify(url));',
        '  }',
        "  const text = stripTypeScriptTypes(source, { mode: 'strip' });",
        "  const specifier = '@/' + name.slice(0, -3);",
        "  if (commonjs && name === 'viewer-holder.ts') {",
        '    const module = { exports: {} };',
        '    new Function("require", "module", "exports", text)(require, module, module.exports);',
        '    loaded.set(specifier, module.exports);',
        '    continue;',
        '  }',
        "  const url = 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');",
        '  urls.set(specifier, url);',
        '  const exported = await import(url);',
        '  loaded.set(specifier, exported);',
        '  loaded.set(url, exported);',
        '}',
        "const { box } = loaded.get('@/viewer-box');",
        "const { rememberViewer } = loaded.get('@/viewer-store');",
        `const before = ${row.read};`,
        "const returned = await rememberViewer('private');",
        `const after = ${row.read};`,
        "const publishedIdentity = !commonjs || loaded.get('@/viewer-holder').box === box;",
        'console.log(JSON.stringify({ before, returned, after, publishedIdentity }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({
      before: row.before,
      returned: row.returned,
      after: row.after,
      publishedIdentity: true,
    });

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/viewer-value'];
    observations.push({
      finding: row.finding,
      name: row.name,
      role: row.role,
      diagnostics,
      native: witnessed,
      board,
      child,
      refusals: compiled.refusals,
      requiresPrivateForObservedNativeMutation: row.mutation,
      controlAdmissionIsObservedOnly: !row.mutation,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(board).toBeDefined();

    expectMutationPrivacy(row, board, child);
  });
});
