import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { writesBetweenCalls } from './support/write-reasons.ts';

interface Case {
  readonly name: string;
  readonly called: string;
  readonly changed: boolean;
  /** Whether the compile refuses a row the run leaves unchanged: a known precision gap. */
  readonly expectedPrivate?: boolean;
  readonly holder?: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly setup?: string;
  readonly barrel?: string;
  readonly priorPrivate?: boolean;
}

/** Imported native BYOB constructors retain output writes to the original imported destination view. */
const SETUP =
  "const reader = new Reader(new ReadableStream({ type: 'bytes', start(controller) { controller.enqueue(new Uint8Array([7])); controller.close(); } }));";

const CASES: readonly Case[] = [
  {
    name: 'reported-imported-byob-constructor-destination',
    called: 'await reader.read(box.bytes);',
    changed: true,
  },
  {
    name: 'renamed-imported-byob-constructor-destination',
    imports: "import { Reader as NativeReader } from '@/reader-constructor';",
    setup:
      "const reader = new NativeReader(new ReadableStream({ type: 'bytes', start(controller) { controller.enqueue(new Uint8Array([7])); controller.close(); } }));",
    called: 'await reader.read(box.bytes);',
    changed: true,
  },
  {
    name: 'namespace-byob-constructor-bracket-read',
    imports: "import * as native from '@/reader-constructor';",
    setup:
      "const reader = new native.Reader(new ReadableStream({ type: 'bytes', start(controller) { controller.enqueue(new Uint8Array([7])); controller.close(); } }));",
    called: "await reader['read'](box.bytes);",
    changed: true,
  },
  {
    name: 'reexported-native-byob-constructor',
    barrel: "export { Reader } from '@/reader-constructor';",
    imports: "import { Reader } from '@/reader-barrel';",
    called: 'await reader.read(box.bytes);',
    changed: true,
  },
  {
    name: 'local-whole-alias-imported-byob-constructor',
    setup:
      "const Native = Reader; const reader = new Native(new ReadableStream({ type: 'bytes', start(controller) { controller.enqueue(new Uint8Array([7])); controller.close(); } }));",
    called: 'await reader.read(box.bytes);',
    changed: true,
  },
  {
    name: 'imported-byob-instance-read-call',
    called: 'await reader.read.call(reader, box.bytes);',
    changed: true,
  },
  {
    name: 'imported-byob-instance-read-apply',
    called: 'await reader.read.apply(reader, [box.bytes]);',
    changed: true,
  },
  {
    name: 'imported-byob-instance-reflected-read',
    called: 'await Reflect.apply(reader.read, reader, [box.bytes]);',
    changed: true,
  },
  {
    name: 'imported-byob-instance-invoked-bound-read',
    called: 'const read = reader.read.bind(reader, box.bytes); await read();',
    changed: true,
  },
  {
    name: 'local-native-byob-destination-existing-private-pin',
    setup:
      "const reader = new ReadableStreamBYOBReader(new ReadableStream({ type: 'bytes', start(controller) { controller.enqueue(new Uint8Array([7])); controller.close(); } }));",
    called: 'await reader.read(box.bytes);',
    changed: true,
    priorPrivate: true,
  },
  {
    // Known precision gap: a method called on a receiver built from an imported constructor is read
    // as handed its byte argument whole, before the reading of the reader's own path that proves
    // this row quiet is asked.
    name: 'imported-default-reader-ignores-destination-quiet',
    helper: 'export const Reader = ReadableStreamDefaultReader;',
    called: 'await (reader.read as (...args: unknown[]) => Promise<unknown>)(box.bytes);',
    changed: false,
    expectedPrivate: true,
  },
  {
    // Known precision gap: a method called on a receiver built from an imported constructor is read
    // as handed its byte argument whole, before the reading of the reader's own path that proves
    // this row quiet is asked.
    name: 'imported-source-constructor-read-does-not-detach',
    helper:
      'export class Reader { constructor(_stream: unknown) {} read(view: Uint8Array): Promise<ReadableStreamReadResult<Uint8Array>> { return Promise.resolve({ done: false, value: view }); } }',
    called: 'await reader.read(box.bytes);',
    changed: false,
    expectedPrivate: true,
  },
  {
    // Known precision gap: a method called on a receiver built from an imported constructor is read
    // as handed its byte argument whole, before the reading of the reader's own path that proves
    // this row quiet is asked.
    name: 'imported-native-reader-own-quiet-read-replacement',
    called:
      'reader.read = async <T extends Exclude<BufferSource, ArrayBuffer>>(view: T) => ({ done: false as const, value: view }); await reader.read(box.bytes);',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'producer-prototype-read-setter-swallows-own-replacement',
    helper:
      "export const Reader = ReadableStreamBYOBReader; const nativeRead = Reader.prototype.read; Object.defineProperty(Reader.prototype, 'read', { configurable: true, get() { return nativeRead; }, set(_method: unknown) {} });",
    called:
      'reader.read = async <T extends Exclude<BufferSource, ArrayBuffer>>(view: T) => ({ done: false as const, value: view }); await reader.read(box.bytes);',
    changed: true,
  },
  {
    name: 'producer-heritage-prototype-setter-swallows-own-replacement',
    helper:
      "export const Reader = ReadableStreamBYOBReader; class Unused extends (() => { const nativeRead = Reader.prototype.read; Object.defineProperty(Reader.prototype, 'read', { configurable: true, get() { return nativeRead; }, set(_method: unknown) {} }); return Reader; })() {} void Unused;",
    called:
      'reader.read = async <T extends Exclude<BufferSource, ArrayBuffer>>(view: T) => ({ done: false as const, value: view }); await reader.read(box.bytes);',
    changed: true,
  },
  {
    name: 'instance-heritage-read-setter-swallows-own-replacement',
    setup:
      "const reader = new Reader(new ReadableStream({ type: 'bytes', start(controller) { controller.enqueue(new Uint8Array([7])); controller.close(); } })); class Unused extends (() => { const nativeRead = reader.read; Object.defineProperty(reader, 'read', { configurable: true, get() { return nativeRead; }, set(_method: unknown) {} }); return class {}; })() {} void Unused;",
    called:
      'reader.read = async <T extends Exclude<BufferSource, ArrayBuffer>>(view: T) => ({ done: false as const, value: view }); await reader.read(box.bytes);',
    changed: true,
  },
];

describe('imported native BYOB constructors retain destination writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_BYOB_CONSTRUCTOR_ROUTE_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.expectedPrivate ?? row.changed;
    const setup = row.setup ?? SETUP;
    const modules: readonly (readonly [string, string])[] = [
      ['reader-constructor.ts', row.helper ?? 'export const Reader = ReadableStreamBYOBReader;'],
      ...(row.barrel === undefined ? [] : [['reader-barrel.ts', row.barrel] as const]),
      ['viewer-box.ts', 'export function box() {} box.bytes = new Uint8Array(8);'],
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { Reader } from '@/reader-constructor';",
          `export async function consumeReader(): Promise<void> { ${setup} ${row.called} }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/consume-reader/route.ts': [
        "import { consumeReader } from '@/viewer-store';",
        'export async function GET() { await consumeReader(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-length={box.bytes.byteLength}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/consume-reader/route.ts',
      'app/boards/layout.tsx',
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
        "const { box } = await import(urls.get('@/viewer-box'));",
        "const { consumeReader } = await import(urls.get('@/viewer-store'));",
        'const state = () => box.bytes.byteLength;',
        'const before = state();',
        'const pending = consumeReader();',
        'const immediate = state();',
        'await pending;',
        'console.log(JSON.stringify({ before, immediate, after: state() }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({
      before: 8,
      immediate: row.changed ? 0 : 8,
      after: row.changed ? 0 : 8,
    });

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    observations.push({
      name: row.name,
      diagnostics,
      native: witnessed,
      board,
      refusals: compiled.refusals,
      expectedPrivate,
      nativeChanged: row.changed,
      priorPrivate: row.priorPrivate ?? false,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes:
        writesBetweenCalls(board?.private) ||
        (board?.private?.includes('a member of which code may change') ?? false),
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
  });
});
