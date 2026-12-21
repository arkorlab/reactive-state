import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { type Compiled, openTypeScript } from '../src/compiler/index.ts';
import { application, type Application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FILE = 'app/boards/[projectId]/middleware.ts';
const CASES = [
  {
    name: 'bare-array-push-tag-receiver',
    before:
      'const shared: unknown[] = []; await requirePublishedProject(params.projectId); shared.push`x`;',
    header: 'String(shared.length)',
    refused: true,
    original: '1',
  },
  {
    name: 'bare-array-unshift-tag-receiver',
    before: `const shared: unknown[] = []; await requirePublishedProject(params.projectId); shared.unshift\`value:\${params.projectId}\`;`,
    header: 'String(shared.length)',
    refused: true,
    original: '2',
  },
  {
    name: 'whole-alias-push-tag-receiver',
    before:
      'const shared: unknown[] = []; const alias = shared; await requirePublishedProject(params.projectId); alias.push`x`;',
    header: 'String(shared.length)',
    refused: true,
    original: '1',
  },
  {
    name: 'selected-property-receiver-existing-pin',
    before:
      'const holder = { shared: [] as unknown[] }; const { shared } = holder; await requirePublishedProject(params.projectId); holder.shared.push`x`;',
    header: 'String(shared.length)',
    refused: true,
    original: '1',
  },
] as const;

function middleware(before: string, header: string): string {
  return `import type { RouteMiddleware } from '@arkorlab/reactive-state/server';
import { requirePublishedProject } from '@/publication';
export default (async ({ params }, next) => {
${before}
const response = await next();
response.headers.set('X-Decision', ${header});
return response;
}) satisfies RouteMiddleware<{ projectId: string }>;`;
}

function assertSplitMismatch(compiled: Compiled, app: Application, refused: boolean): void {
  if (!refused || compiled.refusals.length > 0) return;
  const guard = output(compiled, app, 'middleware/app/boards/[projectId].guard.mts');
  const envelope = output(compiled, app, 'middleware/app/boards/[projectId].envelope.ts');
  const split = node(
    [
      "import { stripTypeScriptTypes } from 'node:module';",
      'const helper = \'const requirePublishedProject = async (id) => ({id,title:"published"});\';',
      String.raw`const load = async (source) => import('data:text/javascript;base64,' + Buffer.from(helper + stripTypeScriptTypes(source.replace(/^import .*;\n/gmu, ''), {mode:'strip'})).toString('base64'));`,
      `const guard = await load(${JSON.stringify(guard)});`,
      `const envelope = await load(${JSON.stringify(envelope)});`,
      "await guard.guard({params:{projectId:'p1'}});",
      "const locals = await envelope.before({request:new Request('https://fixture.test'),params:{projectId:'p1'}});",
      'const response = new Response(); await envelope.after(locals, response);',
      "console.log(response.headers.get('X-Decision'));",
    ].join('\n'),
    app.root,
  );

  expect(split.status).toBe(0);
  expect(split.stdout.trim()).toBe('0');
}

/** An existing admission refusal is a passing pin regardless of which guard supplied it. */
function assertRefused(reasons: readonly string[]): void {
  expect(reasons.length).toBeGreaterThan(0);
}

/** Native receiver tags retain collection writes independently of their substitution arguments. */
describe('shared middleware native tagged receiver writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(async () => {
    const record = process.env['MIDDLEWARE_TAGGED_RECEIVER_OBSERVATIONS'];
    if (record !== undefined) await writeFile(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const source = middleware(row.before, row.header);
    const app = await application({ [FILE]: source });
    apps.push(app);
    const proofFile = path.join(app.root, 'tagged-receiver-native.ts');
    await writeFile(
      proofFile,
      [
        'declare function requirePublishedProject(id: string): Promise<{ id: string; title: string }>; ',
        'export async function run(params: { projectId: string }, next: () => Promise<Response>) {',
        row.before,
        `const response = await next(); response.headers.set('X-Decision', ${row.header}); return response;`,
        '}',
      ].join('\n'),
    );
    using api = openTypeScript(app.root);
    using program = api.createProgram([proofFile], {
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = [
      ...program.getSyntacticDiagnostics(proofFile),
      ...program.getSemanticDiagnostics(proofFile),
    ];

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const original = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const source = ${JSON.stringify(source)};`,
        'const helper = \'const requirePublishedProject = async (id) => ({id,title:"published"});\';',
        String.raw`const code = stripTypeScriptTypes(source.replace(/^import .*;\n/gmu, ''), { mode: 'strip' });`,
        "const run = await import('data:text/javascript;base64,' + Buffer.from(helper + code).toString('base64'));",
        "const response = await run.default({params:{projectId:'p1'}}, async () => new Response()); console.log(response.headers.get('X-Decision'));",
      ].join('\n'),
      app.root,
    );

    expect(original.error).toBeUndefined();
    expect(original.status).toBe(0);
    expect(original.stdout.trim()).toBe(row.original);

    const compiled = compile(app);
    const reasons = compiled.refusals.map((refusal) => refusal.reason);

    assertSplitMismatch(compiled, app, row.refused);

    observations.push({
      name: row.name,
      native: original.stdout.trim(),
      diagnostics: diagnostics.length,
      reasons,
      expectedRefused: row.refused,
    });

    assertRefused(reasons);
  });
});
