import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FILE = 'app/boards/[projectId]/middleware.ts';
const PICK =
  "const pick = (value: string): 'decision' => (value === '' ? 'decision' : 'decision');";
const GUARD = 'const project = await requirePublishedProject(params.projectId);';
const CASES = [
  {
    name: 'a constant key reaches the selected collection',
    before: `const holder = { decision: { allowed: false } }; const { decision } = holder; const key = 'decision'; ${GUARD} holder[key].allowed = project.title.length > 0;`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a constant key reaches what a rest copy shares',
    before: `const holder = { decision: { allowed: false } }; const { ...copy } = holder; const key = 'decision'; ${GUARD} holder[key].allowed = project.title.length > 0;`,
    header: 'String(copy.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'an unread key may reach what a rest copy shares',
    before: `const holder = { decision: { allowed: false } }; const { ...copy } = holder; ${PICK} ${GUARD} holder[pick(project.id)].allowed = project.title.length > 0;`,
    header: 'String(copy.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'an unread key of an unrelated holder stays separate',
    before: `const holder = { decision: { allowed: false } }; const { decision } = holder; const other = { decision: { allowed: false } }; ${PICK} ${GUARD} other[pick(project.id)].allowed = project.title.length > 0;`,
    header: 'String(decision.allowed)',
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

/** A computed key the code shows selects its member; one it does not may select any. */
describe('shared middleware writes through computed keys', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const source = middleware(row.before, row.header);
    const app = await application({ [FILE]: source });
    apps.push(app);
    const proofFile = path.join(app.root, 'computed-key-native.ts');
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

    const expected = expect.stringContaining('A constant both the guard and the host read');

    expect(reasons).toStrictEqual(row.refused ? [expected] : []);
  });
});
