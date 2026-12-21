import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A reflected native Response consumes the body another shared child reads. */
describe('shared children reading a reflected body handoff', () => {
  const { apps, compile } = compilerApplications();
  let observation: unknown;

  afterAll(() => {
    const record = process.env['SHARED_CHILD_REFLECTED_HANDOFF_OBSERVATION'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observation, null, 2));
  });

  it('keeps a child reading the original body private after a reflected Response consumes it', async () => {
    const holder = ['export function box() {}', "box.response = new Response('x');"].join('\n');
    const app = await application({
      'viewer-box.ts': holder,
      'viewer-store.ts': [
        "'use server';",
        "import { box } from '@/viewer-box';",
        'export async function consumeBody(): Promise<void> { await Reflect.construct(Response, [box.response.body]).text(); }',
      ].join('\n'),
      'app/api/consume-body/route.ts': [
        "import { consumeBody } from '@/viewer-store';",
        'export async function GET() { await consumeBody(); return new Response(); }',
      ].join('\n'),
      'components/body-used.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function BodyUsed() {',
        '  return <p>{String(box.response.bodyUsed)}</p>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      'viewer-box.ts',
      'viewer-store.ts',
      'app/api/consume-body/route.ts',
      'components/body-used.reactive.tsx',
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

    const native = node(
      `${holder.replaceAll('export ', '')} const before = box.response.bodyUsed; await Reflect.construct(Response, [box.response.body]).text(); console.log(JSON.stringify({ before, after: box.response.bodyUsed }));`,
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: boolean;
      readonly after: boolean;
    };

    expect(witnessed).toStrictEqual({ before: false, after: true });

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const child = done.manifest?.components['components/body-used'];
    observation = {
      diagnostics: diagnostics.length,
      native: witnessed,
      refusals: done.refusals,
      child,
      emitted: output(done, app, 'components/body-used.authority.mts'),
    };

    expect(child).toBeDefined();
    expect(child?.shareable).not.toBe(true);
    expect(child?.unshared).toBeTypeOf('string');
    expect(child?.unshared?.length).toBeGreaterThan(0);
  });
});
