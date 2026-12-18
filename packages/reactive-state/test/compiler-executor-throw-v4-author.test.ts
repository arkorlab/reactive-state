import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { writesBetweenCalls } from './support/write-reasons.ts';

interface Case {
  readonly name: string;
  readonly body: string;
  readonly changed: boolean;
  readonly identity: boolean;
  readonly expectedPrivate?: boolean;
  /** What `@/viewer-holder` declares besides `holder`. */
  readonly holderModule?: string;
  /** What `@/viewer-store` imports, in place of `holder` alone. */
  readonly imports?: string;
}

const FRESH = "const fresh=Object.assign(()=>{}, {current:'fresh',primitive:'fixed'});";

/** Values a native Promise executor throws reject the construction as its `reject` calls do. */
const CASES: readonly Case[] = [
  {
    name: 'handler-construction-throws-input',
    body: 'const result=await Promise.resolve(holder).then(value=>new Promise<never>(()=>{throw value;})).catch(reason=>reason);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handler-construction-rejects-input',
    body: 'const result=await Promise.resolve(holder).then(value=>new Promise<never>((_,reject)=>{reject(value);})).catch(reason=>reason);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handler-construction-saved',
    body: 'const result=await Promise.resolve(holder).then(value=>{const pending=new Promise<never>(()=>{throw value;});return pending;}).catch(reason=>reason);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handler-construction-function',
    body: 'const result=await Promise.resolve(holder).then(function(value){return new Promise<never>(()=>{throw value;});}).catch(reason=>reason);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handler-construction-forwarded',
    body: 'const result=await Promise.resolve(holder).then(value=>new Promise<never>(()=>{throw value;}).then(()=>0)).catch(reason=>reason);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'rejection-handler-construction',
    body: 'const result=await Promise.reject(holder).then(undefined,reason=>new Promise<never>(()=>{throw reason;})).catch(error=>error);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'catch-handler-construction',
    body: 'const result=await Promise.reject(holder).catch(reason=>new Promise<never>((_,reject)=>{reject(reason);})).catch(error=>error);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handler-thrown-member',
    body: 'const result=await Promise.resolve({box:holder}).then(value=>{throw value.box;}).catch(reason=>reason);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handler-rejected-member',
    body: 'const result=await Promise.resolve({box:holder}).then(value=>Promise.reject(value.box)).catch(reason=>reason);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handler-construction-member',
    body: 'const result=await Promise.resolve({box:holder}).then(value=>new Promise<never>(()=>{throw value.box;})).catch(reason=>reason);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handler-thrown-nested-member',
    body: 'const result=await Promise.resolve({outer:{box:holder}}).then(value=>{throw value.outer.box;}).catch(reason=>reason);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'catch-thrown-member',
    body: 'const result=await Promise.reject({box:holder}).catch(reason=>{throw reason.box;}).catch(error=>error);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'handler-thrown-member-selected-again',
    body: 'const result=await Promise.resolve({box:{inner:holder}}).then(value=>{throw value.box;}).catch(reason=>reason.inner);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'imported-handler-thrown-member',
    holderModule: ' export function pass<T>(reason: T): T { return reason; }',
    imports: "import { holder, pass } from '@/viewer-holder';",
    body: 'const result=await Promise.resolve({box:holder}).then(value=>{throw value.box;}).catch(pass);result.current=id;',
    changed: true,
    identity: true,
  },
  {
    name: 'fresh-throw',
    body: `${FRESH}const result=await new Promise<never>(()=>{throw fresh;}).catch(reason=>reason);result.current=id;`,
    changed: false,
    identity: false,
  },
  {
    name: 'readonly',
    body: 'const result=await new Promise<never>(()=>{throw holder;}).catch(reason=>reason);void result.current;',
    changed: false,
    identity: true,
  },
  {
    name: 'nested-uncalled-throw',
    body: `${FRESH}const result=await new Promise<typeof fresh>(resolve=>{const later=()=>{throw holder;};void later;resolve(fresh);}).catch(reason=>reason);result.current=id;`,
    changed: false,
    identity: false,
  },
  {
    name: 'generator-executor',
    body: `${FRESH}const pending=new Promise<typeof fresh>(function*(){throw holder;});const result=await Promise.race([pending.catch(reason=>reason),fresh]);result.current=id;`,
    changed: false,
    identity: false,
  },
  {
    name: 'async-iife-throw',
    body: `${FRESH}const result=await new Promise<never>((_,reject)=>{void (async()=>{throw holder;})().catch(()=>{});reject(fresh);}).catch(reason=>reason);result.current=id;`,
    changed: false,
    identity: false,
  },
  {
    name: 'generator-iife-throw',
    body: `${FRESH}const result=await new Promise<never>((_,reject)=>{void (function*(){throw holder;})();reject(fresh);}).catch(reason=>reason);result.current=id;`,
    changed: false,
    identity: false,
  },
  {
    name: 'uncalled-closure-throw',
    body: `${FRESH}const result=await new Promise<never>((_,reject)=>{const later=()=>{throw holder;};void later;reject(fresh);}).catch(reason=>reason);result.current=id;`,
    changed: false,
    identity: false,
  },
  {
    name: 'handler-construction-fresh-input',
    body: `${FRESH}const result=await Promise.resolve(fresh).then(value=>new Promise<never>(()=>{throw value;})).catch(reason=>reason);result.current=id;`,
    changed: false,
    identity: false,
  },
  {
    // Known precision gap: main's handed-formal tracking counts a value as written where it is
    // handed to a formal that leaves the function out of sight (thrown, returned or handed on).
    name: 'handler-construction-readonly',
    body: 'const result=await Promise.resolve(holder).then(value=>new Promise<never>(()=>{throw value;})).catch(reason=>reason);void result.current;',
    changed: false,
    identity: true,
    expectedPrivate: true,
  },
  {
    // Known precision gap: main's handed-formal tracking counts a value as written where it is
    // handed to a formal that leaves the function out of sight (thrown, returned or handed on).
    name: 'handler-thrown-other-member-fresh',
    body: `${FRESH}const result=await Promise.resolve({box:holder,other:fresh}).then(value=>{throw value.other;}).catch(reason=>reason);result.current=id;`,
    changed: false,
    identity: false,
    expectedPrivate: true,
  },
  {
    // Known precision gap: main's handed-formal tracking counts a value as written where it is
    // handed to a formal that leaves the function out of sight (thrown, returned or handed on).
    name: 'handler-thrown-member-readonly',
    body: 'const result=await Promise.resolve({box:holder}).then(value=>{throw value.box;}).catch(reason=>reason);void result.current;',
    changed: false,
    identity: true,
    expectedPrivate: true,
  },
];

describe('native Promise executor throw origins', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.expectedPrivate ?? row.changed;
    const modules: readonly (readonly [string, string])[] = [
      [
        'viewer-holder.ts',
        `export function holder() {} holder.current = ''; holder.primitive = 'fixed';${row.holderModule ?? ''}`,
      ],
      [
        'viewer-store.ts',
        [
          row.imports ?? "import { holder } from '@/viewer-holder';",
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
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { holder } from '@/viewer-holder';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={holder.current}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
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
        "await rememberViewer('viewer-a');",
        'const before = holder.current;',
        "const identity = await rememberViewer('viewer-b');",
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
      before: row.changed ? 'viewer-a' : '',
      after: row.changed ? 'viewer-b' : '',
      identity: row.identity,
    });

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes: writesBetweenCalls(board?.private),
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
  });
});
