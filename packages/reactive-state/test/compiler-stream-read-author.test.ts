import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly body: string;
  readonly changed: boolean;
  readonly identity: boolean;
}

/** A native stream read retains queued holder identity. */
const CASES: readonly Case[] = [
  {
    name: 'fresh-chunk',
    body: 'const fresh=Object.assign(()=>{}, {current:"fresh",primitive:"fixed"});const result=(await new ReadableStream<typeof holder>({start(c){c.enqueue(fresh);c.close()}}).getReader().read()).value!;result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'result-shell',
    body: 'const result=(await new ReadableStream<typeof holder>({start(c){c.enqueue(holder);c.close()}}).getReader().read()) as unknown as typeof holder;result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'unawaited-read',
    body: 'const result=new ReadableStream<typeof holder>({start(c){c.enqueue(holder);c.close()}}).getReader().read() as Promise<ReadableStreamReadResult<typeof holder>>&{current?:string};result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'unawaited-chunk',
    body: 'const result=(await new ReadableStream<Promise<typeof holder>>({start(c){c.enqueue(Promise.resolve(holder));c.close()}}).getReader().read()).value! as Promise<typeof holder>&{current?:string};result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'shadow',
    body: 'class ReadableStream{constructor(_source:unknown){}getReader(){return {async read(){return {value:{current:"fresh"}}}}}}const result=(await new ReadableStream({}).getReader().read()).value;result.current=id;',
    changed: false,
    identity: false,
  },
  {
    name: 'own-get-reader',
    body: 'const fresh=Object.assign(()=>{}, {current:"fresh",primitive:"fixed"});const s=new ReadableStream<typeof holder>({start(c){c.enqueue(holder);c.close()}});(s as any).getReader=()=>({read:async()=>({value:fresh})});const result=(await s.getReader().read()).value!;result.current=id;',
    changed: false,
    identity: false,
  },
];

describe('native stream read retains its queued source holder', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.changed;
    const modules: readonly (readonly [string, string])[] = [
      [
        'viewer-holder.ts',
        "export function holder() {} holder.current = ''; holder.primitive = 'fixed';",
      ],
      [
        'viewer-store.ts',
        [
          "import { holder } from '@/viewer-holder';",
          `export async function rememberViewer(id: string) { ${row.body} return (result as unknown) === holder; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export async function GET() { await rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'components/capture.reactive.tsx':
        "import {holder} from '@/viewer-holder';export default function Capture(){return <span>{holder.current}</span>}",
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { holder } from '@/viewer-holder';",
        "import Capture from '@/components/capture.reactive';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={holder.current}><Capture />{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
      'components/capture.reactive.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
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
    const diagnostics = files
      .flatMap((file) => {
        const syntactic = program.getSyntacticDiagnostics(file);
        return [...syntactic, ...program.getSemanticDiagnostics(file)];
      })
      .map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const sources = ${JSON.stringify(modules)};`,
        'const urls = new Map();',
        'for (const [name, original] of sources) {',
        '  let source = original;',
        '  for (const [specifier, url] of urls) {',
        '    source = source.replaceAll(JSON.stringify(specifier), JSON.stringify(url));',
        '    source = source.replaceAll(String.fromCharCode(39) + specifier + String.fromCharCode(39), JSON.stringify(url));',
        '  }',
        "  const text = stripTypeScriptTypes(source, { mode: 'strip' });",
        "  urls.set('@/' + name.slice(0, -3), 'data:text/javascript;base64,' + Buffer.from(text).toString('base64'));",
        '}',
        "const { holder } = await import(urls.get('@/viewer-holder'));",
        "const { rememberViewer } = await import(urls.get('@/viewer-store'));",
        'const before = holder.current;',
        "const identity = await rememberViewer('private');",
        'console.log(JSON.stringify({ before, after: holder.current, identity }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({
      before: '',
      after: row.changed ? 'private' : '',
      identity: row.identity,
    });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    expect(compiled.manifest?.components['components/capture']?.shareable).toBe(!expectedPrivate);
  });
});
