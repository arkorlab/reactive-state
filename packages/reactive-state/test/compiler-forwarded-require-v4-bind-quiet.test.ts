import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';

import { ScriptTarget } from 'typescript/ast';
import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly template: string;
  /** Whether what the handler runs changes what the holder holds. */
  readonly writes: boolean;
  readonly shared: boolean;
  readonly literal?: boolean;
  readonly shadow?: boolean;
  readonly reflectShadow?: boolean;
}
/** The handler loads nothing, but reads `require` otherwise than to call it: it may load any module. */
const CASES: readonly Case[] = [
  {
    name: 'uninvoked-bind',
    template: '(function(){const bound=require.bind(null,$TARGET);void bound})()',
    writes: false,
    shared: false,
  },
];

describe('forwarded native computed require writer admission', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const shadow = row.shadow === true;
    const literal = row.literal === true;
    const sourceTarget = literal ? "'@/holder'" : 'target';
    const invocation = `${row.template.split('$TARGET').join(sourceTarget)};`;
    const handler = [
      ...(shadow ? ['function require(_target:string){return {viewer:"fixed"};}'] : []),
      ...(row.reflectShadow === true
        ? [
            'const Reflect={apply(_fn:unknown,_receiver:unknown,_args:unknown){return {viewer:"fixed"}}};',
          ]
        : []),
      'export function GET(request:Request){',
      "const target=new URL(request.url).searchParams.get('module')!;",
      invocation,
      'return new Response();}',
    ].join('\n');
    const writer = "import {box} from '@/holder';box.viewer=process.env['FIXTURE_VIEWER']??'';";
    const files = {
      'holder.ts': "export const box={viewer:'fixed'};",
      'writers/a.ts': writer,
      'writers/b.ts': writer,
      'app/api/remember/route.ts': handler,
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';import {box} from '@/holder';",
        'export default function Layout({children}:{children:ReactNode}){return <section data-viewer={box.viewer}>{children}</section>}',
      ].join('\n'),
    };
    const app = await application(files);
    apps.push(app);
    const roots = Object.keys(files).map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(roots, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2025.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      target: ScriptTarget.ESNext,
      types: ['node'],
    });
    const diagnostics = roots
      .flatMap((file) => {
        const syntactic = program.getSyntacticDiagnostics(file);
        const semantic = program.getSemanticDiagnostics(file);
        return [...syntactic, ...semantic];
      })
      .map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

    const nativeTarget = literal ? "'./native-holder.cjs'" : 'target';
    const nativeInvocation = `${stripTypeScriptTypes(row.template.split('$TARGET').join(nativeTarget), { mode: 'strip' })};`;
    const native = node(
      [
        "import {createRequire} from 'node:module';import{writeFileSync}from'node:fs';",
        'const actualRequire=createRequire(import.meta.url);',
        "writeFileSync('native-holder.cjs',\"module.exports={viewer:'fixed'};\");",
        'const init="require(\'./native-holder.cjs\').viewer=globalThis.FIXTURE_VIEWER;";',
        "writeFileSync('native-a.cjs',init);writeFileSync('native-b.cjs',init);",
        'const require=actualRequire;',
        `function run(viewer,target){globalThis.FIXTURE_VIEWER=viewer;${shadow ? 'function require(_target){return {viewer:"fixed"};}' : ''}${row.reflectShadow === true ? 'const Reflect={apply(){return {viewer:"fixed"}}};' : ''}${nativeInvocation}}`,
        "const holder=actualRequire('./native-holder.cjs');run('viewer-a','./native-a.cjs');const before=holder.viewer;run('viewer-b','./native-b.cjs');console.log(JSON.stringify({before,after:holder.viewer}));",
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const observed = JSON.parse(native.stdout.trim()) as { before: string; after: string };

    expect(observed.before !== observed.after).toBe(row.writes);

    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    const board = result.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );

    expect(board?.shared).toBe(row.shared);
    expect(board?.private).toBe(
      "runs beside `app/api/remember/route.ts`, which reads `require` otherwise than to call it (`const bound=require.bind(null,target)`), so it may load any module and write what any of them holds between calls: load the module by `require('./x')` or an `import`",
    );
  });
});
