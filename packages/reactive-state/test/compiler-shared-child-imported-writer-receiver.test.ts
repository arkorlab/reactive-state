import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Imported native writer methods can put a private viewer's chunk into a retained stream. */
interface Case {
  readonly name: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly barrel?: string;
  readonly called: string;
  readonly changed: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'an imported writer call changes desired size read by a no-prop child',
    called: 'await write.call(box.writer, id)',
    changed: true,
  },
  {
    name: 'an imported writer apply retains its actual receiver',
    called: 'await write.apply(box.writer, [id])',
    changed: true,
  },
  {
    name: 'a renamed imported writer retains its reflected receiver',
    imports: "import { write as send } from '@/native-helper';",
    called: 'await Reflect.apply(send, box.writer, [id])',
    changed: true,
  },
  {
    name: 'a namespace writer binding retains its captured chunk',
    imports: "import * as native from '@/native-helper';",
    called: 'const send = native.write.bind(box.writer, id); await send()',
    changed: true,
  },
  {
    name: 'an explicit writer reexport retains its invoked receiver',
    barrel: "export { write } from '@/native-helper';",
    imports: "import { write } from '@/native-barrel';",
    called: 'const send = write.bind(box.writer); await send(id)',
    changed: true,
  },
  {
    name: 'a local writer alias retains the imported native receiver',
    called: 'const writer = box.writer; await write.call(writer, id)',
    changed: true,
  },
];

/** Native ESM witnesses keep the paired stream and its writer in the same producer module. */
describe('imported native writers retain readonly-child writer state', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['IMPORTED_NATIVE_WRITER_RECEIVER_READONLY_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder =
      'export function box() {} box.stream = new TransformStream<string, string>(); box.writer = box.stream.writable.getWriter();';
    const helper =
      row.helper ?? 'export const write = WritableStreamDefaultWriter.prototype.write;';
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      ['native-helper.ts', helper],
      ...(row.barrel === undefined ? [] : [['native-barrel.ts', row.barrel] as const]),
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { write } from '@/native-helper';",
          `export async function rememberViewer(id: string): Promise<void> { ${row.called}; }`,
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
      'components/stream-viewer.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function StreamViewer() {',
        '  return <p>{String(box.writer.desiredSize)}</p>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'components/stream-viewer.reactive.tsx',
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
        'const before = box.writer.desiredSize;',
        "const pending = rememberViewer('alice-private');",
        'await Promise.resolve();',
        'const during = box.writer.desiredSize;',
        'let received = null;',
        `if (${String(row.changed)}) {`,
        '  const reader = box.stream.readable.getReader();',
        '  received = (await reader.read()).value ?? null;',
        '  reader.releaseLock();',
        '}',
        'await pending;',
        'console.log(JSON.stringify({ before, during, received, after: box.writer.desiredSize }));',
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: number;
      readonly during: number;
      readonly received: string | null;
      readonly after: number;
    };

    expect(witnessed).toStrictEqual({
      before: 1,
      during: row.changed ? 0 : 1,
      received: row.changed ? 'alice-private' : null,
      after: 1,
    });

    const compiled = compile(app);
    const child = compiled.manifest?.components['components/stream-viewer'];
    const emitted = output(compiled, app, 'components/stream-viewer.authority.mts');
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      refusals: compiled.refusals,
      child,
      emitted,
      expectedNativeChange: row.changed,
      expectedShareable: !row.changed,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(child).toBeDefined();

    const actualSharing = row.changed
      ? {
          shareable: child?.shareable === true,
          reasonType: typeof child?.unshared,
          reasonNonempty: (child?.unshared?.length ?? 0) > 0,
        }
      : {
          shareable: child?.shareable,
          emittedShared: emitted.includes('export const shareable = true;'),
        };
    const expectedSharing = row.changed
      ? { shareable: false, reasonType: 'string', reasonNonempty: true }
      : { shareable: true, emittedShared: true };

    expect(actualSharing).toStrictEqual(expectedSharing);
  });
});
