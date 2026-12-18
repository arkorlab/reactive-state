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
const GUARD = 'await requirePublishedProject(params.projectId);';
const HOLDER = 'const holder = { decision: { allowed: false } };';
const SELECT = 'const { decision } = holder;';
const CHANGE = 'const change = (value: { allowed: boolean }) => { value.allowed = true; };';
const CASES = [
  {
    name: 'an unread selected argument reaches a writing helper',
    before: `${HOLDER} ${SELECT} ${PICK} ${CHANGE} ${GUARD} change(holder[pick(params.projectId)]);`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'nested unread argument hops reach a writing helper',
    before: `const holder = { decision: { decision: { allowed: false } } }; ${SELECT} ${PICK} ${CHANGE} ${GUARD} change(holder[pick(params.projectId)][pick(params.projectId)]);`,
    header: 'String(decision.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a whole holder alias retains its unread argument',
    before: `${HOLDER} ${SELECT} const alias = holder; ${PICK} ${CHANGE} ${GUARD} change(alias[pick(params.projectId)]);`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a rest copy retains the unread argument collection',
    before: `${HOLDER} const { ...copy } = holder; ${PICK} ${CHANGE} ${GUARD} change(holder[pick(params.projectId)]);`,
    header: 'String(copy.decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'an unread array argument retains a selected element',
    before: `const holder = [{ allowed: false }]; const [decision] = holder; const index = (value: string): 0 => (value === '' ? 0 : 0); ${CHANGE} ${GUARD} change(holder[index(params.projectId)]);`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a known selected argument remains refused',
    before: `${HOLDER} ${SELECT} ${CHANGE} ${GUARD} change(holder.decision);`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'an unrelated unread argument stays separate',
    before: `${HOLDER} ${SELECT} const other = { decision: { allowed: false } }; ${PICK} ${CHANGE} ${GUARD} change(other[pick(params.projectId)]);`,
    header: 'String(decision.allowed)',
    refused: false,
    original: 'false',
  },
  {
    name: 'an own-data object wrapper carries an unread collection to a writer',
    before: `${HOLDER} ${SELECT} ${PICK} const change = (value: { inner: { allowed: boolean } }) => { value.inner.allowed = true; }; ${GUARD} change({ inner: holder[pick(params.projectId)] });`,
    header: 'String(decision.allowed)',
    refused: true,
    original: 'true',
  },
  {
    name: 'a literal array wrapper carries an unread collection to a writer',
    before: `${HOLDER} ${SELECT} ${PICK} const change = (value: [{ allowed: boolean }]) => { value[0].allowed = true; }; ${GUARD} change([holder[pick(params.projectId)]]);`,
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

/** Unread call arguments retain shared collection identity before the readonly-callee proof. */
describe('shared middleware escapes through unread selected arguments', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const source = middleware(row.before, row.header);
    const app = await application({ [FILE]: source });
    apps.push(app);
    const proofFile = path.join(app.root, 'unread-call-escape-native.ts');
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
