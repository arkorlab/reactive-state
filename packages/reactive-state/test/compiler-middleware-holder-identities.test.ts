import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FILE = 'app/boards/[projectId]/middleware.ts';
const CHANGE =
  'const project = await requirePublishedProject(params.projectId); holder.decision.allowed = project.title.length > 0;';
const CASES = [
  {
    name: 'a selected object retains writes through its original holder',
    before: `const holder = { decision: { allowed: false } }; const { decision } = holder; const read = () => decision.allowed; ${CHANGE}`,
    header: 'String(read())',
    refused: true,
    original: 'true',
  },
  {
    name: 'a renamed selection retains its holder identity',
    before: `const holder = { decision: { allowed: false } }; const { decision: chosen } = holder; const read = () => chosen.allowed; ${CHANGE}`,
    header: 'String(read())',
    refused: true,
    original: 'true',
  },
  {
    name: 'a nested selection retains the selected original collection',
    before:
      'const holder = { nested: { decision: { allowed: false } } }; const { nested: { decision } } = holder; const read = () => decision.allowed; const project = await requirePublishedProject(params.projectId); holder.nested.decision.allowed = project.title.length > 0;',
    header: 'String(read())',
    refused: true,
    original: 'true',
  },
  {
    name: 'an array selection retains its original array member',
    before:
      'const holder = [{ allowed: false }]; const [decision] = holder; const read = () => decision.allowed; const project = await requirePublishedProject(params.projectId); holder[0].allowed = project.title.length > 0;',
    header: 'String(read())',
    refused: true,
    original: 'true',
  },
  {
    name: 'a whole holder alias retains the selected collection',
    before: `const holder = { decision: { allowed: false } }; const alias = holder; const { decision } = alias; const read = () => decision.allowed; ${CHANGE}`,
    header: 'String(read())',
    refused: true,
    original: 'true',
  },
  {
    name: 'a selected written default retains its original collection',
    before:
      'const fallback = { allowed: false }; const { decision = fallback } = {}; const read = () => decision.allowed; const project = await requirePublishedProject(params.projectId); fallback.allowed = project.title.length > 0;',
    header: 'String(read())',
    refused: true,
    original: 'true',
  },
  {
    name: 'a direct selected mutation remains refused',
    before:
      'const { decision } = { decision: { allowed: false } }; const project = await requirePublishedProject(params.projectId); decision.allowed = project.title.length > 0;',
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a readonly selected collection remains accepted',
    before:
      'const holder = { decision: { allowed: false } }; const { decision } = holder; await requirePublishedProject(params.projectId);',
    header: 'String(decision.allowed)',
    refused: false,
    original: 'false',
  },
  {
    name: 'a duplicate holder name retains its existing admission refusal',
    before:
      'const holder = { decision: { allowed: false } }; const { decision } = holder; { const holder = { decision: { allowed: false } }; const project = await requirePublishedProject(params.projectId); holder.decision.allowed = project.title.length > 0; }',
    header: 'String(decision.allowed)',
    refused: true,
    reason: 'declared again',
    original: 'false',
  },
  {
    name: 'a call answer retains the collection it is given',
    before: `const holder = { decision: { allowed: false } }; const wrap = (value: { allowed: boolean }) => ({ a: value }); const { a } = wrap(holder.decision); ${CHANGE}`,
    header: 'String(a.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'an object spread copy retains its nested collections',
    before: `const holder = { decision: { allowed: false } }; const { decision } = { ...holder }; ${CHANGE}`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'an array call answer retains its elements',
    before: `const holder = { decision: { allowed: false } }; const [first] = [holder.decision].slice(); ${CHANGE}`,
    header: 'String(first.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a selection through a pattern-declared holder retains it',
    before: `const { holder } = { holder: { decision: { allowed: false } } }; const { decision } = holder; ${CHANGE}`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    // Already refused: a default taken by no key selects the whole call.
    name: 'a call default retains the collection it is given',
    before: `const holder = { decision: { allowed: false } }; const wrap = (value: { allowed: boolean }) => value; const { a = wrap(holder.decision) } = {} as { a?: { allowed: boolean } }; ${CHANGE}`,
    header: 'String(a.allowed)',
    refused: true,
    original: 'true',
  },
  {
    // Conservative: no member a spread copies is selected, so its primitive keeps the source.
    name: 'a primitive copied through an object spread keeps its source',
    before: `const holder = { decision: { allowed: false } }; const { allowed } = { ...holder.decision }; ${CHANGE}`,
    header: 'String(allowed)',
    refused: true,
    original: 'false',
  },
  {
    name: 'a call answer of an unrelated collection stays separate',
    before: `const holder = { decision: { allowed: false } }; const other = { allowed: false }; const wrap = (value: { allowed: boolean }) => ({ a: value }); const { a } = wrap(other); ${CHANGE}`,
    header: 'String(a.allowed)',
    refused: false,
    original: 'false',
  },
  {
    name: 'a rest copy shares the nested collections it copies',
    before: `const holder = { decision: { allowed: false } }; const { ...copy } = holder; ${CHANGE}`,
    header: 'String(copy.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a rest copy shares a nested collection written through an alias',
    before:
      'const holder = { decision: { allowed: false } }; const { ...copy } = holder; const inner = holder.decision; const project = await requirePublishedProject(params.projectId); inner.allowed = project.title.length > 0;',
    header: 'String(copy.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a nested mutating call reaches a rest copy',
    before:
      'const holder = { list: [false] }; const { ...copy } = holder; const project = await requirePublishedProject(params.projectId); holder.list.push(project.title.length > 0);',
    header: "copy.list.join(',')",
    refused: true,
    original: 'false,true',
  },
  {
    name: 'an array rest copy shares the elements it copies',
    before:
      'const holder = [{ allowed: false }, { allowed: false }]; const [, ...copy] = holder; const project = await requirePublishedProject(params.projectId); holder[1].allowed = project.title.length > 0;',
    header: 'String(copy[0].allowed)',
    refused: true,
    original: 'true',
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

/** Selected collection aliases retain their source identity without retaining copied primitives. */
describe('shared middleware selected holder identities', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const source = middleware(row.before, row.header);
    const app = await application({ [FILE]: source });
    apps.push(app);
    const proofFile = path.join(app.root, 'holder-identity-native.ts');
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

    const reason = 'reason' in row ? row.reason : 'A constant both the guard and the host read';

    const expected = expect.stringContaining(reason);

    expect(reasons).toStrictEqual(row.refused ? [expected] : []);
  });
});
