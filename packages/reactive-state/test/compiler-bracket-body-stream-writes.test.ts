import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** The layout and the native witness observe the same body state across separate requests. */
const STATE = '({ used: box.response.bodyUsed, locked: box.response.body?.locked ?? false })';
const USED = { used: true, locked: false } as const;
const LOCKED = { used: false, locked: true } as const;
const QUIET = { used: false, locked: false } as const;

/** What the holder's body is, what the store runs on it, and what the native run sees after. */
interface Case {
  readonly name: string;
  /** The holder's body, where it is not a `Response`. */
  readonly body?: string;
  /** What the holder declares besides its body. */
  readonly extra?: string;
  readonly called: string;
  readonly after: { readonly used: boolean; readonly locked: boolean };
  readonly changed: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'a Response literal body key retains cancellation',
    called: "await box.response['body']!.cancel()",
    after: USED,
    changed: true,
  },
  {
    name: 'a Request literal body key retains cancellation',
    body: "new Request('data:text/plain,ok', { method: 'POST', body: 'x' })",
    called: "await box.response['body']!.cancel()",
    after: USED,
    changed: true,
  },
  {
    name: 'a literal template body key retains cancellation',
    called: 'await box.response[`body`]!.cancel()',
    after: USED,
    changed: true,
  },
  {
    name: 'a constant body key retains cancellation',
    called: "const BODY = 'body' as const; await box.response[BODY]!.cancel()",
    after: USED,
    changed: true,
  },
  {
    name: 'an erased body assertion retains cancellation',
    called: "await (box.response['body']! as NonNullable<typeof box.response.body>).cancel()",
    after: USED,
    changed: true,
  },
  {
    name: 'a whole bracket body alias retains cancellation',
    called: "const body = box.response['body']; await body!.cancel()",
    after: USED,
    changed: true,
  },
  {
    name: 'whole Request and body aliases retain cancellation',
    body: "new Request('data:text/plain,ok', { method: 'POST', body: 'x' })",
    called: "const response = box.response; const body = response['body']; await body!.cancel()",
    after: USED,
    changed: true,
  },
  {
    name: 'a bracket body reader retains its existing lock write',
    called: "void box.response['body']!.getReader()",
    after: LOCKED,
    changed: true,
  },
  {
    name: 'a bracket body pipe retains its existing body write',
    called: "await box.response['body']!.pipeTo(new WritableStream())",
    after: USED,
    changed: true,
  },
  {
    name: 'a computed destructured body retains cancellation',
    called: "const { ['body']: body } = box.response; await body!.cancel()",
    after: USED,
    changed: true,
  },
];

describe('literal bracket body streams retain existing stream writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['BRACKET_BODY_STREAM_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const body = 'body' in row ? row.body : "new Response('x')";
    const extra = 'extra' in row ? row.extra : '';
    const holder = `export function box() {} box.response = ${body}; ${extra}`;
    const app = await application({
      'viewer-box.ts': holder,
      'viewer-store.ts': [
        "'use server';",
        "import { box } from '@/viewer-box';",
        `export async function rememberViewer(): Promise<void> { ${row.called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export async function GET() { await rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-body={BODY_STATE}>{children}</section>;'.replace(
          'BODY_STATE',
          () => `JSON.stringify(${STATE})`,
        ),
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
    observations.push({
      name: row.name,
      phase: 'diagnostics',
      diagnostics: diagnostics.map(({ code, text }) => ({ code, text })),
    });

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const nativeHolder = holder.replaceAll('export ', '');
    const nativeSource = String.raw`${nativeHolder} const before = ${STATE}; async function run() { ${row.called}; } await run(); const after = ${STATE}; process.stdout.write(JSON.stringify({ before, after }) + '\n', () => process.exit(0));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: { readonly used: boolean; readonly locked: boolean };
      readonly after: { readonly used: boolean; readonly locked: boolean };
    };
    observations.push({ name: row.name, phase: 'native', native: witnessed });

    expect(witnessed).toStrictEqual({ before: QUIET, after: row.after });
    expect(JSON.stringify(witnessed.before) !== JSON.stringify(witnessed.after)).toBe(row.changed);

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    observations.push({
      name: row.name,
      phase: 'manifest',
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
