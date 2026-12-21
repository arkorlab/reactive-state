import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** An importer retains the original stream of a producer's native body for a shared child. */
describe('shared children reading an imported cloned original body stream', () => {
  const { apps, compile } = compilerApplications();
  let observation: unknown;

  afterAll(() => {
    const record = process.env['SHARED_CHILD_IMPORTED_CLONE_OBSERVATION'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observation, null, 2));
  });

  it('keeps a child reading an imported original stream lock private after its body is cloned', async () => {
    const producer = "export const response = new Response('x');";
    const holder = [
      "import { response } from '@/body-source';",
      'export function box() {}',
      'box.response = response;',
      'box.stream = response.body;',
    ].join('\n');
    const app = await application({
      'body-source.ts': producer,
      'viewer-box.ts': holder,
      'viewer-store.ts': [
        "'use server';",
        "import { box } from '@/viewer-box';",
        'export async function cloneBody(): Promise<void> { void box.response.clone(); }',
      ].join('\n'),
      'app/api/clone-body/route.ts': [
        "import { cloneBody } from '@/viewer-store';",
        'export async function GET() { await cloneBody(); return new Response(); }',
      ].join('\n'),
      'components/stream-lock.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function StreamLock() {',
        '  return <p>{String(box.stream?.locked ?? false)}</p>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      'body-source.ts',
      'viewer-box.ts',
      'viewer-store.ts',
      'app/api/clone-body/route.ts',
      'components/stream-lock.reactive.tsx',
    ].map((file) => path.join(app.src, file));
    using api = openTypeScript(app.root);
    using program = api.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.asynciterable.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files.flatMap((file) => program.getSyntacticDiagnostics(file));
    diagnostics.push(...files.flatMap((file) => program.getSemanticDiagnostics(file)));

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const nativeHolder = holder
      .replace("import { response } from '@/body-source';\n", '')
      .replaceAll('export ', '');
    const native = node(
      `${producer.replace('export ', '')} ${nativeHolder} const before = { locked: box.stream?.locked ?? false, bodyUsed: box.response.bodyUsed }; void box.response.clone(); const after = { locked: box.stream?.locked ?? false, bodyUsed: box.response.bodyUsed }; process.stdout.write(JSON.stringify({ before, after }), () => process.exit(0));`,
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: { readonly locked: boolean; readonly bodyUsed: boolean };
      readonly after: { readonly locked: boolean; readonly bodyUsed: boolean };
    };

    expect(witnessed).toStrictEqual({
      before: { locked: false, bodyUsed: false },
      after: { locked: true, bodyUsed: false },
    });

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const child = done.manifest?.components['components/stream-lock'];
    observation = {
      diagnostics: diagnostics.length,
      native: witnessed,
      refusals: done.refusals,
      child,
      emitted: output(done, app, 'components/stream-lock.authority.mts'),
    };

    expect(child).toBeDefined();
    expect(child?.shareable).not.toBe(true);
    expect(child?.unshared).toBeTypeOf('string');
    expect(child?.unshared?.length).toBeGreaterThan(0);
  });
});
