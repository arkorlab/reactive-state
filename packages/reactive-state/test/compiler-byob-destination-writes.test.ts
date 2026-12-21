import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const BYTE_STREAM =
  "new ReadableStream({ type: 'bytes', start(controller) { controller.enqueue(new Uint8Array([7])); controller.close(); } })";
const BYOB = `const reader = ${BYTE_STREAM}.getReader({ mode: 'byob' });`;

const CASES = [
  {
    name: 'a native BYOB read detaches its imported destination',
    called: 'await reader.read(box.bytes)',
    shared: false,
  },
  {
    name: 'a bracket BYOB read retains its destination',
    called: "await reader['read'](box.bytes)",
    shared: false,
  },
  {
    name: 'a whole reader alias retains native output identity',
    called: 'const alias = reader; await alias.read(box.bytes)',
    shared: false,
  },
  {
    name: 'a whole stream alias retains its native BYOB reader',
    setup: `const stream = ${BYTE_STREAM}; const alias = stream; const reader = alias.getReader({ mode: 'byob' });`,
    called: 'await reader.read(box.bytes)',
    shared: false,
  },
  {
    name: 'a native BYOB prototype call retains its supplied destination',
    called: 'await ReadableStreamBYOBReader.prototype.read.call(reader, box.bytes)',
    shared: false,
  },
  {
    name: 'a native BYOB instance apply retains its supplied destination',
    called: 'await reader.read.apply(reader, [box.bytes])',
    shared: false,
  },
  {
    name: 'Reflect apply retains a native BYOB output argument',
    called: 'await Reflect.apply(ReadableStreamBYOBReader.prototype.read, reader, [box.bytes])',
    shared: false,
  },
  {
    name: 'an immutable native BYOB callable alias retains its output',
    called:
      'const read = ReadableStreamBYOBReader.prototype.read; await read.call(reader, box.bytes)',
    shared: false,
  },
  {
    name: 'an invoked bound BYOB read retains its output argument',
    called: 'const read = reader.read.bind(reader); await read(box.bytes)',
    shared: false,
  },
  {
    name: 'a fixed output tuple retains its BYOB destination',
    called: 'const args = [box.bytes] as const; await reader.read(...args)',
    shared: false,
  },
  {
    name: 'a native BYOB reader construction retains its output argument',
    setup: `const reader = new ReadableStreamBYOBReader(${BYTE_STREAM});`,
    called: 'await reader.read(box.bytes)',
    shared: false,
  },
  {
    name: 'an inline native BYOB reader retains its output argument',
    setup: '',
    called: `await ${BYTE_STREAM}.getReader({ mode: 'byob' }).read(box.bytes)`,
    shared: false,
  },
  {
    name: 'a source own read method does not gain a native output position',
    setup:
      'const reader = { read(view: Uint8Array) { return Promise.resolve({ done: false as const, value: view }); } };',
    called: 'await reader.read(box.bytes)',
    shared: true,
  },
  {
    name: 'a lexical ReadableStream constructor keeps its own reader',
    setup:
      "class ReadableStream { getReader(_options: unknown) { return { read(view: Uint8Array) { return Promise.resolve({ done: false as const, value: view }); } }; } } const reader = new ReadableStream().getReader({ mode: 'byob' });",
    called: 'await reader.read(box.bytes)',
    shared: true,
  },
  {
    name: 'a lexical BYOB reader constructor keeps its own read',
    setup: `class ReadableStreamBYOBReader { constructor(_stream: unknown) {} read(view: Uint8Array) { return Promise.resolve({ done: false as const, value: view }); } } const reader = new ReadableStreamBYOBReader(${BYTE_STREAM});`,
    called: 'await reader.read(box.bytes)',
    shared: true,
  },
  {
    name: 'an exposed reader returned by a replaced acquisition keeps its native output',
    setup: `const exposed = ${BYTE_STREAM}.getReader({ mode: 'byob' }); Object.defineProperty(exposed, 'read', { get() { return ReadableStreamBYOBReader.prototype.read; }, set(_value: unknown) {} }); const stream = ${BYTE_STREAM}; Object.defineProperty(stream, 'getReader', { value: () => exposed }); const reader = stream.getReader({ mode: 'byob' });`,
    called:
      'reader.read = async <T extends Exclude<BufferSource, ArrayBuffer>>(view: T) => ({ done: false as const, value: view }); return reader.read(box.bytes)',
    shared: false,
  },
] as const;

/**
 * Rows Node shows quiet that the compile refuses all the same. Known precision gap: a lexical class
 * or an own method takes the place of the platform's stream or reader, and its `read` answers the
 * view it is given, which the compile counts as written where the answer is used.
 */
const REFUSED_ANYWAY: ReadonlySet<string> = new Set([
  'a lexical BYOB reader constructor keeps its own read',
  'a lexical ReadableStream constructor keeps its own reader',
  'a source own read method does not gain a native output position',
]);

describe('source-known BYOB reads retain imported destination writes', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const setup = 'setup' in row ? row.setup : BYOB;
    const app = await application({
      'viewer-box.ts': 'export function box() {} box.bytes = new Uint8Array(8);',
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        `export async function rememberViewer() { ${setup} ${row.called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export async function GET() { await rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-byte-length={box.bytes.byteLength}>{children}</section>;',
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

    const nativeSource = `function box() {} box.bytes = new Uint8Array(8); async function run() { ${setup} ${row.called}; } await run(); console.log(JSON.stringify({ length: box.bytes.byteLength }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);
    expect(JSON.parse(native.stdout.trim())).toStrictEqual({ length: row.shared ? 8 : 0 });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    const shared = row.shared && !REFUSED_ANYWAY.has(row.name);

    expect(board).toMatchObject({ shared });
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(!shared);
  });
});
