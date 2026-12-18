import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly declared?: string;
  readonly imports?: string;
  readonly body: string;
  readonly shared: boolean;
  readonly deferred: 'effect' | 'event' | 'ref' | 'none';
  readonly server?: true;
}

const REACT = "import { useCallback, useEffect, useMemo } from 'react';";
const LOAD = 'void import(SPECIFIER);';
const HELPER = `const load = () => { ${LOAD} };`;
const CASES: readonly Case[] = [
  {
    name: 'computed-load-only-in-effect',
    body: `useEffect(() => { ${LOAD} }, []); return null;`,
    shared: true,
    deferred: 'effect',
  },
  {
    name: 'computed-load-effect-helper',
    declared: HELPER,
    body: 'useEffect(load, []); return null;',
    shared: true,
    deferred: 'effect',
  },
  {
    name: 'computed-load-aliased-react-effect',
    imports: "import { useEffect as onMount } from 'react';",
    body: `onMount(() => { ${LOAD} }, []); return null;`,
    shared: true,
    deferred: 'effect',
  },
  {
    name: 'computed-load-native-event',
    body: `return <button onClick={() => { ${LOAD} }}>load</button>;`,
    shared: true,
    deferred: 'event',
  },
  {
    name: 'computed-load-native-event-helper',
    declared: HELPER,
    body: 'return <button onClick={load}>load</button>;',
    shared: true,
    deferred: 'event',
  },
  {
    name: 'computed-load-useCallback-native-event',
    body: [
      `const load = useCallback(() => { ${LOAD} }, []); `,
      'return <button onClick={load}>load</button>;',
    ].join(''),
    shared: true,
    deferred: 'event',
  },
  {
    name: 'computed-load-native-ref',
    body: `return <p ref={() => { ${LOAD} }}>load</p>;`,
    shared: true,
    deferred: 'ref',
  },
  {
    name: 'computed-load-client-render-stays-private',
    body: `${LOAD} return null;`,
    shared: false,
    deferred: 'none',
  },
  {
    name: 'computed-load-memo-initializer-stays-private',
    body: `useMemo(() => { ${LOAD} }, []); return null;`,
    shared: false,
    deferred: 'none',
  },
  {
    name: 'computed-load-mixed-helper-stays-private',
    declared: HELPER,
    body: 'useEffect(load, []); load(); return null;',
    shared: false,
    deferred: 'effect',
  },
  {
    name: 'computed-load-module-startup-stays-private',
    declared: LOAD,
    body: 'return null;',
    shared: false,
    deferred: 'none',
  },
  {
    name: 'computed-load-local-effect-name-stays-private',
    imports: '',
    declared: 'function useEffect(run: () => void) { run(); }',
    body: `useEffect(() => { ${LOAD} }); return null;`,
    shared: false,
    deferred: 'none',
  },
  {
    name: 'computed-load-server-render-stays-private',
    imports: '',
    body: `${LOAD} return null;`,
    server: true,
    shared: false,
    deferred: 'none',
  },
];

/** Computed imports confined to deferred React work never execute while the document is rendered. */
describe('browser-only computed module loading', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['BROWSER_COMPUTED_LOAD_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const key = `browser-computed-load:${row.name}`;
    const payload = `globalThis[Symbol.for(${JSON.stringify(key)})].loads += 1; export default 'loaded';`;
    const specifier = `data:text/javascript,${encodeURIComponent(payload)}`;
    const reader = [
      row.server === true ? '' : "'use client';",
      row.imports ?? REACT,
      `const SPECIFIER = ${JSON.stringify(specifier)};`,
      row.declared ?? '',
      `export default function Reader() { ${row.body} }`,
    ].join('\n');
    const app = await application({
      'computed-reader.tsx': reader,
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import Reader from '@/computed-reader';",
        'export default function Layout({children}:{children:ReactNode}) {',
        'return <section><Reader />{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = ['computed-reader.tsx', 'app/boards/layout.tsx'].map((name) =>
      path.join(app.src, name),
    );
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      noUncheckedIndexedAccess: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const emitted = checker.transpileModule(reader, {
      fileName: 'computed-reader.tsx',
      compilerOptions: { jsx: JsxEmit.ReactJSX, module: ModuleKind.ESNext },
      reportDiagnostics: true,
    });

    expect(emitted.diagnostics ?? []).toStrictEqual([]);

    const native = node(
      [
        "import { createElement } from 'react';",
        "import { renderToString } from 'react-dom/server';",
        `const key = Symbol.for(${JSON.stringify(key)});`,
        'const state = { loads: 0, effects: [] }; globalThis[key] = state;',
        "const realReact = import.meta.resolve('react');",
        `const shim = 'import * as actual from ' + JSON.stringify(realReact) + '; export * from ' + JSON.stringify(realReact) + '; export function useEffect(run, dependencies) { globalThis[Symbol.for(${JSON.stringify(key)})].effects.push(run); return actual.useEffect(run, dependencies); }';`,
        "const shimURL = 'data:text/javascript;base64,' + Buffer.from(shim).toString('base64');",
        `let source = ${JSON.stringify(emitted.outputText)};`,
        'source = source.replaceAll(JSON.stringify("react"), JSON.stringify(shimURL));',
        "source = source.replaceAll(String.fromCharCode(39) + 'react' + String.fromCharCode(39), JSON.stringify(shimURL));",
        'source = source.replaceAll(JSON.stringify("react/jsx-runtime"), JSON.stringify(import.meta.resolve("react/jsx-runtime")));',
        "source = source.replaceAll(String.fromCharCode(39) + 'react/jsx-runtime' + String.fromCharCode(39), JSON.stringify(import.meta.resolve('react/jsx-runtime')));",
        "const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');",
        'const { default: Reader } = await import(url);',
        'let captured;',
        'function Capture() { captured = Reader(); return captured; }',
        'const html = renderToString(createElement(Capture));',
        'await new Promise((resolve) => setImmediate(resolve));',
        'const serverLoads = state.loads;',
        'for (const run of state.effects) run();',
        row.deferred === 'event' ? 'captured.props.onClick();' : '',
        row.deferred === 'ref' ? 'captured.props.ref(null);' : '',
        'await new Promise((resolve) => setImmediate(resolve));',
        'console.log(JSON.stringify({ serverLoads, deferredLoads: state.loads, html }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly serverLoads: number;
      readonly deferredLoads: number;
      readonly html: string;
    };

    expect({
      serverLoads: witnessed.serverLoads,
      deferredLoads: witnessed.deferredLoads,
    }).toStrictEqual({
      serverLoads: row.shared ? 0 : 1,
      deferredLoads: 1,
    });

    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      refusals: compiled.refusals,
      board,
      expectedShared: row.shared,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(board).toBeDefined();
    expect(board?.shared).toBe(row.shared);
    expect(board?.private?.includes('import()') ?? false).toBe(!row.shared);
  });
});
