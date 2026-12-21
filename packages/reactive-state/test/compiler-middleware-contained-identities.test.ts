import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FILE = 'app/boards/[projectId]/middleware.ts';
const GUARD = 'const project = await requirePublishedProject(params.projectId);';
const CHANGE = 'project.title.length > 0';
const CASES = [
  {
    name: 'a write through a holder reaches the collection it holds',
    before:
      'const decision = { allowed: false }; const copied = { decision }; await requirePublishedProject(params.projectId); copied.decision.allowed = true;',
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a renamed holder member reaches its collection',
    before: `const decision = { allowed: false }; const copied = { held: decision }; ${GUARD} copied.held.allowed = ${CHANGE};`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a member in brackets reaches its collection',
    before: `const decision = { allowed: false }; const copied = { decision }; ${GUARD} copied['decision'].allowed = ${CHANGE};`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'an array holder reaches the collection it holds',
    before: `const decision = { allowed: false }; const copied = [decision]; ${GUARD} copied[0].allowed = ${CHANGE};`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a nested holder reaches the collection it holds',
    before: `const decision = { allowed: false }; const copied = { nested: { decision } }; ${GUARD} copied.nested.decision.allowed = ${CHANGE};`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a whole alias of a holder reaches its collection',
    before: `const decision = { allowed: false }; const copied = { decision }; const alias = copied; ${GUARD} alias.decision.allowed = ${CHANGE};`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a member alias of a holder reaches its collection',
    before: `const decision = { allowed: false }; const copied = { decision }; const inner = copied.decision; ${GUARD} inner.allowed = ${CHANGE};`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a mutating method through a holder reaches its array',
    before: `const ids = [params.projectId]; const copied = { ids }; ${GUARD} copied.ids.push(project.id);`,
    header: "ids.join(',')",
    refused: true,
    original: 'p1,p1',
  },
  {
    name: 'a count through a holder reaches its collection',
    before:
      'const decision = { count: 0 }; const copied = { decision }; await requirePublishedProject(params.projectId); copied.decision.count++;',
    header: 'String(decision.count)',
    refused: true,
    original: '1',
  },
  {
    name: 'a deletion through a holder reaches its collection',
    before:
      'const decision: { allowed?: boolean } = { allowed: false }; const copied = { decision }; await requirePublishedProject(params.projectId); delete copied.decision.allowed;',
    header: 'String(decision.allowed)',
    refused: true,
    original: 'undefined',
  },
  {
    name: 'a held collection handed to a writing function',
    before:
      'const decision = { allowed: false }; const copied = { decision }; const change = (value: { allowed: boolean }) => { value.allowed = true; }; await requirePublishedProject(params.projectId); change(copied.decision);',
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a member alias of a holder handed to a writing function',
    before:
      'const decision = { allowed: false }; const copied = { decision }; const inner = copied.decision; const change = (value: { allowed: boolean }) => { value.allowed = true; }; await requirePublishedProject(params.projectId); change(inner);',
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a holder handed to a function writing within it',
    before:
      'const decision = { allowed: false }; const copied = { decision }; const change = (value: { decision: { allowed: boolean } }) => { value.decision.allowed = true; }; await requirePublishedProject(params.projectId); change(copied);',
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: "a rest copy's source member handed to a writing function",
    before:
      'const holder = { decision: { allowed: false } }; const { ...copy } = holder; const change = (value: { allowed: boolean }) => { value.allowed = true; }; await requirePublishedProject(params.projectId); change(holder.decision);',
    header: 'String(copy.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'the collection itself handed to a writing function',
    before:
      'const decision = { allowed: false }; const change = (value: { allowed: boolean }) => { value.allowed = true; }; await requirePublishedProject(params.projectId); change(decision);',
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a collection written directly is read through its holder',
    before: `const decision = { allowed: false }; const copied = { decision }; ${GUARD} decision.allowed = ${CHANGE};`,
    header: 'String(copied.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a primitive the holder copies stays separate',
    before: `const decision = { allowed: false }; const copied = { allowed: decision.allowed }; ${GUARD} copied.allowed = ${CHANGE};`,
    header: 'String(decision.allowed)',
    refused: false,
    original: 'false',
  },
  {
    name: 'a holder only read stays accepted',
    before:
      'const decision = { allowed: false }; const copied = { decision }; await requirePublishedProject(params.projectId);',
    header: 'String(copied.decision.allowed)',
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

/** A collection held in another reaches what a write through that holder writes. */
describe('shared middleware contained identities', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const source = middleware(row.before, row.header);
    const app = await application({ [FILE]: source });
    apps.push(app);
    const proofFile = path.join(app.root, 'contained-identity-native.ts');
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

    const bound = expect.stringContaining('A constant both the guard and the host read');

    expect(reasons).toStrictEqual(row.refused ? [bound] : []);
  });
});
