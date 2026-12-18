import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'call uploads a retained body stream',
    called:
      "await fetch.call(undefined, url, { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit)",
    changed: true,
    uploaded: ['x'],
  },
  {
    name: 'apply uploads a retained body stream',
    called:
      "await fetch.apply(undefined, [url, { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit])",
    changed: true,
    uploaded: ['x'],
  },
  {
    name: 'Reflect apply uploads the held stream',
    called:
      "await Reflect.apply(fetch, undefined, [url, { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit])",
    changed: true,
    uploaded: ['x'],
  },
  {
    name: 'invoked bound upload keeps the stream',
    called:
      "const send = fetch.bind(undefined, url, { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit); await send()",
    changed: true,
    uploaded: ['x'],
  },
  {
    name: 'bound runtime init keeps the stream',
    called:
      "const send = fetch.bind(undefined, url); await send({ method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit)",
    changed: true,
    uploaded: ['x'],
  },
  {
    name: 'call fixed tuple keeps its upload',
    called:
      "await fetch.call(undefined, ...([url, { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit] as const))",
    changed: true,
    uploaded: ['x'],
  },
  {
    name: 'direct fetch upload already writes',
    called:
      "await fetch(url, { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit)",
    changed: true,
    uploaded: ['x'],
  },
] as const;

/** Explicit upload streams are observed after native fetch has completed, using loopback only. */
describe('native fetch wrappers retain explicit body stream handoffs', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['FETCH_WRAPPER_BODY_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder = "export function box() {} box.response = new Response('x');";
    const app = await application({
      'viewer-box.ts': holder,
      'viewer-store.ts': [
        "'use server';",
        "import { box } from '@/viewer-box';",
        `export async function rememberViewer(): Promise<void> { const url: string = 'http://fixture.invalid/upload'; ${row.called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export async function GET() { await rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-used={String(box.response.bodyUsed)}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = ['viewer-box.ts', 'viewer-store.ts', 'app/api/remember/route.ts'].map((file) =>
      path.join(app.src, file),
    );
    const layout = path.join(app.src, 'app/boards/layout.tsx');
    using api = openTypeScript(app.root);
    using program = api.createProgram([...files, layout], {
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.asynciterable.d.ts'],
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
    diagnostics.push(...program.getSyntacticDiagnostics(layout));

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const nativeSource = `${holder.replace('export ', '')} export async function observe(url: string) { const before = box.response.bodyUsed; ${row.called}; return { before, after: box.response.bodyUsed }; }`;
    const native = node(
      [
        "import { createServer } from 'node:http';",
        "import { stripTypeScriptTypes } from 'node:module';",
        'const uploaded = [];',
        "const server = createServer((request, response) => { let text = ''; request.setEncoding('utf8'); request.on('data', (chunk) => { text += chunk; }); request.on('end', () => { uploaded.push(text); response.end('ok'); }); });",
        "const deadline = setTimeout(() => { server.closeAllConnections(); server.close(); console.error('loopback upload deadline'); process.exit(1); }, 10000); deadline.unref();",
        "await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });",
        'try {',
        'const address = server.address();',
        "if (address === null || typeof address === 'string') throw new Error('missing loopback address');",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "const source = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
        "const witnessed = await source.observe('http://127.0.0.1:' + address.port + '/upload');",
        'console.log(JSON.stringify({ ...witnessed, uploaded }));',
        '} finally {',
        'server.closeAllConnections();',
        'await new Promise((resolve, reject) => server.close((error) => { if (error) reject(error); else resolve(); }));',
        'clearTimeout(deadline);',
        '}',
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: boolean;
      readonly after: boolean;
      readonly uploaded: readonly string[];
    };

    expect(witnessed).toStrictEqual({ before: false, after: row.changed, uploaded: row.uploaded });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      shared: board?.shared,
      private: board?.private,
      expectedShared: !row.changed,
    });

    expect(board?.shared).toBe(!row.changed);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(row.changed);
  });
});
