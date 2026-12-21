import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { type Compiled, openTypeScript } from '../src/compiler/index.ts';
import { application, type Application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FILE = 'app/boards/[projectId]/middleware.ts';
const GUARD = 'await requirePublishedProject(params.projectId);';
const HOLDER = 'const holder = { decision: { allowed: false } };';
const SELECT = 'const { decision } = holder;';
const CHANGE = 'const change = (value: { allowed: boolean }) => { value.allowed = true; };';
const CONDITIONAL = 'params.projectId ? holder.decision : holder.decision';
const CASES = [
  {
    name: 'a conditional argument retains its selected collection',
    before: `${HOLDER} ${SELECT} ${CHANGE} ${GUARD} change(${CONDITIONAL});`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a nested conditional retains the selected collection',
    before: `${HOLDER} ${SELECT} ${CHANGE} ${GUARD} change(params.projectId ? (params.projectId.length ? holder.decision : holder.decision) : holder.decision);`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'an own-data object wrapper retains a conditional selection',
    before: `${HOLDER} ${SELECT} const change = (value: { inner: { allowed: boolean } }) => { value.inner.allowed = true; }; ${GUARD} change({ inner: ${CONDITIONAL} });`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a literal array wrapper retains a conditional selection',
    before: `${HOLDER} ${SELECT} const change = (value: [{ allowed: boolean }]) => { value[0].allowed = true; }; ${GUARD} change([${CONDITIONAL}]);`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a rest copy shares a collection selected by a conditional',
    before: `${HOLDER} const { ...copy } = holder; ${CHANGE} ${GUARD} change(${CONDITIONAL});`,
    header: 'String(copy.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a known direct selected argument remains refused',
    before: `${HOLDER} ${SELECT} ${CHANGE} ${GUARD} change(holder.decision);`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'an unrelated conditional holder stays separate',
    before: `${HOLDER} ${SELECT} const other = { decision: { allowed: false } }; ${CHANGE} ${GUARD} change(params.projectId ? other.decision : other.decision);`,
    header: 'String(decision.allowed)',
    refused: false,
    original: 'false',
  },
  {
    name: 'a conditional spread still shares its nested collection value',
    before: `${HOLDER} ${SELECT} const change = (value: { decision: { allowed: boolean } }) => { value.decision.allowed = true; }; ${GUARD} change({ ...(params.projectId ? holder : holder) });`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a comma result retains the collection passed to a writer',
    before: `${HOLDER} ${SELECT} ${CHANGE} ${GUARD} change((void params.projectId, holder.decision));`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a logical result retains its possible collection argument',
    before: `${HOLDER} ${SELECT} const change = (value: false | { allowed: boolean }) => { if (value) value.allowed = true; }; ${GUARD} change(Boolean(params.projectId) && holder.decision);`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a shared conditional alias retains identity after a copied-shell visit',
    before: `${HOLDER} ${SELECT} const selected = params.projectId ? holder.decision : holder.decision; const change = (value: { kept: { allowed: boolean }; allowed: boolean }) => { value.kept.allowed = true; }; ${GUARD} change({ kept: selected, ...selected });`,
    header: 'String(decision.allowed)',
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

/** Conditional call arguments retain selected identity without turning copied shells into aliases. */
describe('shared middleware escapes through conditional selected arguments', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const source = middleware(row.before, row.header);
    const app = await application({ [FILE]: source });
    apps.push(app);
    const proofFile = path.join(app.root, 'conditional-call-escape-native.ts');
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
