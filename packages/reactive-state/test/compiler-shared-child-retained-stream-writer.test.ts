import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Selected retained native stream owners retain the immediate writer queue change before cleanup. */
interface Case {
  readonly name: string;
  readonly holder?: string;
  readonly called: string;
  readonly changed: boolean;
  readonly closes?: boolean;
  readonly priorPrivate?: boolean;
  readonly expectWriterGlobal?: boolean;
  readonly conservativePrivate?: boolean;
  readonly expectedChildPrivate?: boolean;
}

/** The reported bound-writer shape is private through its existing untracked global. */
function writerGlobalReason(
  row: Case,
  route: string | undefined,
  child: string | undefined,
): boolean {
  return (
    row.expectWriterGlobal !== true ||
    ((route?.includes('WritableStreamDefaultWriter') ?? false) &&
      (child?.includes('WritableStreamDefaultWriter') ?? false))
  );
}

const CASES: readonly Case[] = [
  {
    name: 'default-transform-prior-native-alias-writer',
    holder:
      'const Native = TransformStream; void Native; class Duplex extends TransformStream<string, string> {} export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'default-transform-prior-class-alias-writer',
    holder:
      'class Duplex extends TransformStream<string, string> {} const Alias = Duplex; void Alias; export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'default-transform-prior-holder-alias-writer',
    holder:
      'class Duplex extends TransformStream<string, string> {} export function box() {} box.stream = new Duplex(); const alias = box; void alias; box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },

  {
    name: 'reported-explicit-transform-writer',
    holder:
      'class Duplex extends TransformStream<string, string> { constructor() { super(); } } export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'explicit-transform-reflect-writer',
    holder:
      'class Duplex extends TransformStream<string, string> { constructor() { super(); } } export function box() {} box.stream = Reflect.construct(Duplex, []) as Duplex; box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'explicit-transform-extra-statement-writer',
    holder:
      'class Duplex extends TransformStream<string, string> { constructor() { super(); void 0; } } export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'explicit-transform-body-alias-writer',
    holder:
      'class Duplex extends TransformStream<string, string> { constructor() { super(); } } const Alias = Duplex; void Alias; export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'explicit-transform-independent-writable-quiet',
    conservativePrivate: true,
    holder:
      'class Duplex extends TransformStream<string,string> { constructor() { super(); } override get writable(): WritableStream<string> { return {getWriter() { return {desiredSize:1, write(_value: string) { return Promise.resolve(); }}; }} as unknown as WritableStream<string>; } } export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();',
    called: 'return box.writer.write(id);',
    changed: false,
  },

  {
    name: 'reported-bound-native-writer-constructor',
    priorPrivate: true,
    expectWriterGlobal: true,
    holder:
      'const Writer = WritableStreamDefaultWriter.bind(null); export function box() {} box.stream = new TransformStream<string, string>(); box.writer = new Writer(box.stream.writable);',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'bound-native-writer-constructor-alias',
    priorPrivate: true,
    expectWriterGlobal: true,
    holder:
      'const Writer = WritableStreamDefaultWriter.bind(null); const Alias = Writer; export function box() {} box.stream = new TransformStream<string, string>(); box.writer = new Alias(box.stream.writable);',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },

  {
    name: 'peer-writer-holder-alias-override-quiet',
    conservativePrivate: true,
    expectedChildPrivate: true,
    holder:
      "class Duplex extends TransformStream<string,string> {} export function box() {} box.stream = new Duplex(); const alias = box; Object.defineProperty(alias.stream, 'writable', {configurable:true, value:{getWriter() { return {desiredSize:1, write(_value: string) { return Promise.resolve(); }}; }}}); box.writer = box.stream.writable.getWriter();",
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'peer-writer-holder-computed-override-quiet',
    conservativePrivate: true,
    holder:
      "class Duplex extends TransformStream<string,string> {} export function box() {} box.stream = new Duplex(); const key: string = 'stream'; Object.defineProperty((box as unknown as Record<string, Duplex>)[key]!, 'writable', {configurable:true, value:{getWriter() { return {desiredSize:1, write(_value: string) { return Promise.resolve(); }}; }}}); box.writer = box.stream.writable.getWriter();",
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'writer-subclass-const-constructor-alias',
    holder:
      'class Duplex extends TransformStream<string, string> {} const Alias = Duplex; export function box() {} box.stream = new Alias(); box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'peer-writer-subclass-instance-override-quiet',
    conservativePrivate: true,
    holder:
      "class Duplex extends TransformStream<string,string> {} export function box() {} box.stream = new Duplex(); Object.defineProperty(box.stream, 'writable', {configurable:true, value:{getWriter() { return {desiredSize:1, write(_value: string) { return Promise.resolve(); }}; }}}); box.writer = box.stream.writable.getWriter();",
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'peer-writer-subclass-prototype-override-quiet',
    conservativePrivate: true,
    holder:
      "class Duplex extends TransformStream<string,string> {} export function box() {} box.stream = new Duplex(); Object.defineProperty(Duplex.prototype, 'writable', {configurable:true, get() { return {getWriter() { return {desiredSize: 1, write(_value: string) { return Promise.resolve(); }}; }}; }}); box.writer = box.stream.writable.getWriter();",
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'peer-writer-subclass-getwriter-prototype-quiet',
    conservativePrivate: true,
    holder:
      "class Output extends WritableStream<string> {} export function box() {} box.stream = new Output(); Object.defineProperty(Output.prototype, 'getWriter', {configurable:true, value() { return {desiredSize: 1, write(_value: string) { return Promise.resolve(); }}; }}); box.writer = box.stream.getWriter();",
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'writer-subclass-reflect-default',
    holder:
      'class Duplex extends TransformStream<string, string> {} export function box() {} box.stream = Reflect.construct(Duplex, []) as Duplex; box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'writer-subclass-quiet-reflect-newtarget',
    conservativePrivate: true,
    holder:
      'class Duplex extends TransformStream<string, string> {} class Fixed extends Duplex { override get writable(): WritableStream<string> { return {getWriter() { return {desiredSize: 1, write(_value: string) { return Promise.resolve(); }}; }} as unknown as WritableStream<string>; } } export function box() {} box.stream = Reflect.construct(Duplex, [], Fixed) as Duplex; box.writer = box.stream.writable.getWriter();',
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'writer-subclass-quiet-new-argument-effect',
    conservativePrivate: true,
    holder:
      "class Duplex extends TransformStream<string, string> {} export function box() {} box.stream = new Duplex((Object.defineProperty(Duplex.prototype, 'writable', {get() { return {getWriter() { return {desiredSize: 1, write(_value: string) { return Promise.resolve(); }}; }}; }}), {})); box.writer = box.stream.writable.getWriter();",
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'writer-subclass-quiet-prototype-after-new',
    conservativePrivate: true,
    holder:
      "class Duplex extends TransformStream<string, string> {} export function box() {} box.stream = new Duplex(); Object.defineProperty(TransformStream.prototype, 'writable', {configurable:true, get() { return {getWriter() { return {desiredSize: 1, write(_value: string) { return Promise.resolve(); }}; }}; }}); box.writer = box.stream.writable.getWriter();",
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'writer-subclass-quiet-native-prototype',
    conservativePrivate: true,
    holder:
      "Object.defineProperty(TransformStream.prototype, 'writable', {configurable:true, get() { return {getWriter() { return {desiredSize: 1, write(_value: string) { return Promise.resolve(); }}; }}; }}); class Duplex extends TransformStream<string, string> {} export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();",
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'writer-subclass-quiet-getwriter-override',
    conservativePrivate: true,
    holder:
      'class Output extends WritableStream<string> { override getWriter(): WritableStreamDefaultWriter<string> { return {desiredSize:1, write(_value: string) { return Promise.resolve(); }} as unknown as WritableStreamDefaultWriter<string>; } } export function box() {} box.stream = new Output(); box.writer = box.stream.getWriter();',
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'writer-subclass-derived-transform',
    holder:
      'class Base extends TransformStream<string, string> {} class Duplex extends Base {} export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'writer-subclass-direct-writable',
    holder:
      'class Output extends WritableStream<string> {} export function box() {} box.stream = new Output(); box.writer = box.stream.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'writer-subclass-quiet-override',
    conservativePrivate: true,
    holder:
      'class Duplex extends TransformStream<string, string> { override get writable(): WritableStream<string> { return {getWriter() { return {desiredSize: 1, write(_value: string) { return Promise.resolve(); }}; }} as unknown as WritableStream<string>; } } export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();',
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'writer-subclass-quiet-field-effect',
    conservativePrivate: true,
    holder:
      "class Duplex extends TransformStream<string, string> { flag = (Object.defineProperty(this, 'writable', {value: {getWriter() { return {desiredSize: 1, write(_value: string) { return Promise.resolve(); }}; }}}), 0); } export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();",
    called: 'return box.writer.write(id);',
    changed: false,
  },
  {
    name: 'writer-subclass-reported-transform',
    holder:
      'class Duplex extends TransformStream<string, string> {} export function box() {} box.stream = new Duplex(); box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'reported-retained-transform-owner-void-write',
    holder:
      'export function box() {} box.stream = new TransformStream<string, string>(); box.writer = box.stream.writable.getWriter();',
    called: 'void box.writer.write(id); return Promise.resolve();',
    changed: true,
  },
  {
    name: 'retained-transform-owner-constant-alias',
    holder:
      'export function box() {} box.stream = new TransformStream<string, string>(); const stream = box.stream; box.writer = stream.writable.getWriter();',
    called: 'return box.writer.write(id);',
    changed: true,
  },
  {
    name: 'retained-nested-transform-owner-member',
    holder:
      'export function box() {} box.state = { stream: new TransformStream<string, string>() }; box.stream = box.state.stream; box.writer = box.state.stream.writable.getWriter();',
    called: 'return box.writer.write(id);',
    changed: true,
  },
  {
    name: 'retained-bracket-transform-owner-selection',
    holder:
      "export function box() {} box['stream'] = new TransformStream<string, string>(); box.writer = box['stream']['writable']['getWriter']();",
    called: 'return box.writer.write(id);',
    changed: true,
  },
  {
    name: 'retained-transform-writable-constant-alias',
    holder:
      'export function box() {} box.stream = new TransformStream<string, string>(); const writable = box.stream.writable; box.writer = writable.getWriter();',
    called: 'return box.writer.write(id);',
    changed: true,
  },
  {
    name: 'retained-transform-owner-close-writes-queue',
    holder:
      'export function box() {} box.stream = new TransformStream<string, string>(); box.writer = box.stream.writable.getWriter();',
    called: 'return box.writer.close();',
    changed: true,
    closes: true,
  },
  {
    name: 'retained-encoder-stream-owner-write',
    holder:
      'export function box() {} box.stream = new TextEncoderStream(); box.writer = box.stream.writable.getWriter();',
    called: 'return box.writer.write(id);',
    changed: true,
  },
  {
    name: 'retained-decoder-stream-owner-write',
    holder:
      'export function box() {} box.stream = new TextDecoderStream(); box.writer = box.stream.writable.getWriter();',
    called: 'return box.writer.write(new TextEncoder().encode(id));',
    changed: true,
  },
  {
    name: 'retained-whole-writable-stream-owner-write',
    holder:
      'export function box() {} box.stream = new WritableStream<string>(); box.writer = box.stream.getWriter();',
    called: 'return box.writer.write(id);',
    changed: true,
  },
  {
    name: 'constant-transform-owner-existing-private-pin',
    holder:
      'const stream = new TransformStream<string, string>(); export function box() {} box.stream = stream; box.writer = stream.writable.getWriter();',
    called: 'return box.writer.write(id);',
    changed: true,
    priorPrivate: true,
  },
];

describe('retained native stream owners retain queued writes in no-prop children', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['RETAINED_STREAM_WRITER_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder =
      row.holder ??
      'export function box() {} box.writer = new WritableStream<unknown>().getWriter();';
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      [
        'viewer-store.ts',
        [
          "import { box } from '@/viewer-box';",
          `export function rememberViewer(id: string): Promise<void> { ${row.called} }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export function GET() { void rememberViewer('private').catch(() => {}); return new Response(); }",
      ].join('\n'),
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET(): Response { return new Response(null, { status: 404 }); }',
      'components/stream-viewer.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function StreamViewer() { return <p>{String(box.writer.desiredSize)}</p>; }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-size={String(box.writer.desiredSize)}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
      'app/api/fixture/shared-child-counts/route.ts',
      'components/stream-viewer.reactive.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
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

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    // Isolated ESM preserves the producer's lexical scope and shared module identity.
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
        'void box.writer.closed?.catch(() => {});',
        'void box.writer.ready?.catch(() => {});',
        'const before = box.writer.desiredSize;',
        "const pending = rememberViewer('private');",
        'void pending.catch(() => {});',
        'const during = box.writer.desiredSize;',
        'const reader = box.stream.readable?.getReader();',
        'if (reader !== undefined) {',
        `  if (${String(row.changed)}) await reader.read();`,
        '  else await reader.cancel();',
        '  reader.releaseLock();',
        '}',
        'await pending;',
        `const completed = ${String(row.closes === true)} ? box.writer.desiredSize : undefined;`,
        'box.writer.releaseLock?.();',
        'console.log(JSON.stringify({ before, during, completed }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: number;
      readonly during: number;
      readonly completed?: number | null;
    };

    const expectedDuring = row.changed ? 0 : 1;
    const expectedNative =
      row.closes === true
        ? { before: 1, during: 1, completed: 0 }
        : { before: 1, during: expectedDuring };

    expect(witnessed).toStrictEqual(expectedNative);

    const done = compile(app);
    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    const child = done.manifest?.components['components/stream-viewer'];
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      refusals: done.refusals,
      board,
      child,
      expectedShared: !row.changed,
      priorPrivate: row.priorPrivate ?? false,
    });

    expect({
      refusals: done.refusals,
      boardPresent: board !== undefined,
      routeShared: board?.shared,
      childPresent: child !== undefined,
      childShareable: child?.shareable,
    }).toStrictEqual({
      refusals: [],
      boardPresent: true,
      routeShared: !(row.conservativePrivate ?? row.changed),
      childPresent: true,
      childShareable: !(row.expectedChildPrivate ?? row.conservativePrivate ?? row.changed),
    });
    expect(writerGlobalReason(row, board?.private, child?.unshared)).toBe(true);
    expect(
      (row.priorPrivate ?? false) ||
        /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(row.conservativePrivate ?? row.changed);
  });
});
