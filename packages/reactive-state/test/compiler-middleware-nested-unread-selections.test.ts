import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { type Compiled, openTypeScript } from '../src/compiler/index.ts';
import { application, type Application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FILE = 'app/boards/[projectId]/middleware.ts';
const PICK =
  "const pick = (value: string): 'decision' => (value === '' ? 'decision' : 'decision');";
const GUARD = 'const project = await requirePublishedProject(params.projectId);';
const NESTED = 'const holder = { decision: { decision: { allowed: false } } };';
const SELECT = 'const { decision } = holder;';
const WRITE = 'holder[pick(project.id)][pick(project.id)].allowed = project.title.length > 0;';
const CASES = [
  {
    name: 'two unread hops reach the selected collection',
    before: `${NESTED} ${SELECT} ${PICK} ${GUARD} ${WRITE}`,
    header: 'String(decision.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'three unread hops retain the enclosing holder',
    before: `const holder = { decision: { decision: { decision: { allowed: false } } } }; ${SELECT} ${PICK} ${GUARD} holder[pick(project.id)][pick(project.id)][pick(project.id)].allowed = project.title.length > 0;`,
    header: 'String(decision.decision.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a whole alias retains two unread hops',
    before: `${NESTED} ${SELECT} const alias = holder; ${PICK} ${GUARD} alias[pick(project.id)][pick(project.id)].allowed = project.title.length > 0;`,
    header: 'String(decision.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'two unread array hops retain a selected element',
    before: `const holder = [[{ allowed: false }]]; const [decision] = holder; const index = (value: string): 0 => (value === '' ? 0 : 0); ${GUARD} holder[index(project.id)][index(project.id)].allowed = project.title.length > 0;`,
    header: 'String(decision[0].allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a single unread hop remains refused',
    before: `const holder = { decision: { allowed: false } }; ${SELECT} ${PICK} ${GUARD} holder[pick(project.id)].allowed = project.title.length > 0;`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a known outer selection still reaches an unread member',
    before: `${NESTED} ${SELECT} ${PICK} ${GUARD} holder.decision[pick(project.id)].allowed = project.title.length > 0;`,
    header: 'String(decision.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'two unread hops of an unrelated holder stay separate',
    before: `${NESTED} ${SELECT} const other = { decision: { decision: { allowed: false } } }; ${PICK} ${GUARD} other[pick(project.id)][pick(project.id)].allowed = project.title.length > 0;`,
    header: 'String(decision.decision.allowed)',
    refused: false,
    original: 'false',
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
  expect(split.stdout.trim()).toBe('false');
}

/** An unresolved inner selection does not discard possible enclosing collection writes. */
describe('shared middleware writes through nested unread selections', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const source = middleware(row.before, row.header);
    const app = await application({ [FILE]: source });
    apps.push(app);
    const proofFile = path.join(app.root, 'nested-unread-native.ts');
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

    expect(original.status).toBe(0);
    expect(original.stdout.trim()).toBe(row.original);

    const compiled = compile(app);
    const reasons = compiled.refusals.map((refusal) => refusal.reason);

    assertSplitMismatch(compiled, app, row.refused);

    const expected = expect.stringContaining('A constant both the guard and the host read');

    expect(reasons).toStrictEqual(row.refused ? [expected] : []);
  });
});
