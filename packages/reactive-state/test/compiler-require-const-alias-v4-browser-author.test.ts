import path from 'node:path';

import { ScriptTarget } from 'typescript/ast';
import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('browser-only constant require alias', () => {
  const { apps, compile } = compilerApplications();

  it('does not attribute an effect-only load to the server render', async () => {
    const app = await application({
      'holder.ts': "export const box={viewer:'fixed'};",
      'writers/a.ts': "import {box} from '@/holder';box.viewer=process.env['FIXTURE_VIEWER']??'';",
      'reader.tsx': [
        "'use client';import {useEffect} from 'react';",
        "export default function Reader(){const target='./writer';useEffect(()=>{const load=require;load(target)},[]);return null;}",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';import {box} from '@/holder';import Reader from '@/reader';",
        'export default function Layout({children}:{children:ReactNode}){return <section data-viewer={box.viewer}><Reader />{children}</section>}',
      ].join('\n'),
    });
    apps.push(app);
    const files = ['holder.ts', 'writers/a.ts', 'reader.tsx', 'app/boards/layout.tsx'].map((file) =>
      path.join(app.src, file),
    );
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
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
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const native = node(
      [
        "import {createRequire} from 'node:module';import{writeFileSync}from'node:fs';",
        "writeFileSync('native-holder.cjs',\"module.exports={viewer:'fixed'};\");",
        "writeFileSync('native-writer.cjs',\"require('./native-holder.cjs').viewer=globalThis.FIXTURE_VIEWER;\");",
        "const require=createRequire(import.meta.url);const box=require('./native-holder.cjs');",
        "const effects=[];function useEffect(run){effects.push(run)};function Reader(){const target='./native-writer.cjs';useEffect(()=>{const load=require;load(target)},[]);return null}",
        "globalThis.FIXTURE_VIEWER='viewer';Reader();const before=box.viewer;effects[0]();console.log(JSON.stringify({before,after:box.viewer}));",
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });
    expect(JSON.parse(native.stdout.trim())).toStrictEqual({ before: 'fixed', after: 'viewer' });

    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    const board = result.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );

    expect(board?.shared).toBe(true);
  });
});
