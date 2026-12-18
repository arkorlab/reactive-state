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
  /** How the handler loads a function by `require` and hands it the holder; `$HELPER` is the helper's specifier. */
  readonly template: string;
  readonly shared: boolean;
}

/** A function a module of the application's that `require` loads may write what it is handed; a library's does not. */
const CASES: readonly Case[] = [
  {
    name: 'destructured-required-writer',
    template: 'const {remember}=require($HELPER);remember(box,viewer);',
    shared: false,
  },
  {
    name: 'required-writer-member',
    template: 'require($HELPER).remember(box,viewer);',
    shared: false,
  },
];

describe('functions a native require loads, handed the holder', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const handler = [
      "import {box} from '@/holder';",
      'export function GET(request:Request){',
      "const viewer=new URL(request.url).searchParams.get('viewer')??'';",
      row.template.replaceAll('$HELPER', "'@/helper'"),
      'return new Response();}',
    ].join('\n');
    const files = {
      'holder.ts': "export const box={viewer:'fixed'};",
      'helper.ts':
        'export function remember(target:{viewer:string},value:string){target.viewer=value;}',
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

    const nativeInvocation = stripTypeScriptTypes(
      row.template.replaceAll('$HELPER', "'./native-helper.cjs'"),
      { mode: 'strip' },
    );
    const native = node(
      [
        "import {createRequire} from 'node:module';import{writeFileSync}from'node:fs';",
        'const require=createRequire(import.meta.url);',
        'writeFileSync(\'native-helper.cjs\',"exports.remember=(target,value)=>{target.viewer=value;};");',
        "const box={viewer:'fixed'};",
        `function run(viewer){${nativeInvocation}}`,
        "run('viewer-a');const before=box.viewer;run('viewer-b');console.log(JSON.stringify({before,after:box.viewer}));",
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const observed = JSON.parse(native.stdout.trim()) as { before: string; after: string };

    expect(observed.before !== observed.after).toBe(!row.shared);

    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    const board = result.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );

    expect(board?.shared).toBe(row.shared);
  });
});
