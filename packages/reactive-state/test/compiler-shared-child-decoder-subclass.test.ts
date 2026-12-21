import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  { name: 'retained subclass', setup: 'class Decoder extends TextDecoder {}', changed: true },
  {
    name: 'two-level retained subclass',
    setup: 'class Base extends TextDecoder {} class Decoder extends Base {}',
    changed: true,
  },
  {
    name: 'overridden decoder stays conservative',
    setup:
      "class Decoder extends TextDecoder { override decode(_bytes?:BufferSource,_options?:TextDecodeOptions){return 'fixed'} }",
    changed: false,
    private: true,
  },
] as const;

describe('a private root with a retained TextDecoder subclass and no-state child', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const holder = `${row.setup} export function box() {} box.decoder = new Decoder();`;
    const modules: Record<string, string> = {
      'viewer-box.ts': holder,
      'viewer-store.ts': [
        "'use server';",
        "import { box } from '@/viewer-box';",
        'export async function remember(): Promise<void> { box.decoder.decode(new Uint8Array([0xc2]), { stream: true }); }',
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { remember } from '@/viewer-store';",
        'export async function GET() { await remember(); return new Response(); }',
      ].join('\n'),
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET(): Response { return new Response(null, { status: 404 }); }',
      'components/decoder-stamp.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function DecoderStamp() { return <span>{box.decoder.decode(new Uint8Array([0xa2]))}</span>; }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { cookies } from 'next/headers';",
        "import DecoderStamp from '@/components/decoder-stamp.reactive';",
        'export default async function Layout({ children }: { children: ReactNode }) {',
        " const viewer = (await cookies()).get('viewer')?.value ?? '';",
        ' return <section data-viewer={viewer}><DecoderStamp />{children}</section>;',
        '}',
      ].join('\n'),
    };
    const app = await application(modules);
    apps.push(app);
    const files = Object.keys(modules).map((file) => path.join(app.src, file));
    using api = openTypeScript(app.root);
    using program = api.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files.flatMap((file) => program.getSyntacticDiagnostics(file));

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const contextUrl = new URL('../src/server/context.ts', import.meta.url).href;
    const untrackedUrl = new URL('../src/server/untracked.ts', import.meta.url).href;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const { evaluate } = await import(${JSON.stringify(contextUrl)});`,
        `const { watchUntracked } = await import(${JSON.stringify(untrackedUrl)});`,
        `const text=stripTypeScriptTypes(${JSON.stringify(holder)}, { mode:'strip' });`,
        "const { box }=await import('data:text/javascript;base64,'+Buffer.from(text).toString('base64'));",
        'const reads=[]; watchUntracked(); const ctx={shared:{boundToRequest:(value)=>reads.push(value)}};',
        'const before=await evaluate(ctx,async()=>box.decoder.decode(new Uint8Array([0xa2])));',
        'box.decoder.decode(new Uint8Array([0xc2]),{stream:true});',
        'const after=await evaluate(ctx,async()=>box.decoder.decode(new Uint8Array([0xa2])));',
        'console.log(JSON.stringify({before,after,reads}));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const observed = JSON.parse(native.stdout.trim()) as {
      before: string;
      after: string;
      reads: string[];
    };

    expect(observed.reads).toStrictEqual([]);
    expect(observed.before !== observed.after).toBe(row.changed);

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/decoder-stamp'];

    expect(board?.shared).toBe(false);
    expect(child?.shareable).toBe(!(row.changed || ('private' in row && row.private)));
  });
});
