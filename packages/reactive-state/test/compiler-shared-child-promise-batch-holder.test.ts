import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly body: string;
  readonly changed: boolean;
  readonly identity: boolean;
  readonly priorPrivate?: boolean;
  readonly expectedPrivate?: boolean;
  readonly conservativePrivate?: boolean;
}

/** Native fulfillment aliases are separate from each unawaited Promise wrapper and contained field. */
const CASES: readonly Case[] = [
  {
    name: 'reported-awaited-native-all-retains-selected-holder',
    body: 'const result = (await Promise.all([holder]))[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'awaited-native-race-retains-holder',
    body: 'const result = await Promise.race([holder]); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'awaited-native-any-retains-holder',
    body: 'const result = await Promise.any([holder]); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'finite-input-tuple-alias-all',
    body: 'const inputs = [holder] as const; const result = (await Promise.all(inputs))[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'native-all-awaits-resolved-element',
    body: 'const result = (await Promise.all([Promise.resolve(holder)]))[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'saved-native-all-result-selected-holder',
    body: 'const values = await Promise.all([holder]); const result = values[0]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'unknown-runtime-index-selects-possible-all-element',
    body: 'const values = await Promise.all([holder]); const index = id.length - id.length; const result = values[index]!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'native-race-retains-later-possible-fulfillment',
    body: 'const pending = new Promise<typeof holder>(() => {}); const result = await Promise.race([pending, holder]); result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'native-any-retains-later-fulfilled-input',
    body: "const result = await Promise.any([Promise.reject(new Error('ignored')), holder]); result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'native-batch-fresh-selected-element-quiet',
    body: "const result = (await Promise.all([{ current: '' }]))[0]!; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'source-owned-batch-factory-keeps-fresh-result',
    body: "const Promise = { all(_input: readonly unknown[]) { return [{ current: '' }]; } }; const result = (await Promise.all([holder]))[0]!; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'native-batch-selected-holder-readonly-quiet',
    body: 'const result = (await Promise.all([holder]))[0]!; void result.current;',
    changed: false,
    identity: true,
  },
  {
    name: 'source-helper-list-keeps-contained-promise-unawaited',
    body: 'function inputs() { return [{ pending: Promise.resolve(holder) }]; } const result = (await Promise.all(inputs()))[0]!.pending as Promise<typeof holder> & { current?: string }; result.current = id;',
    changed: false,
    identity: false,
  },
  {
    name: 'existing-native-resolve-private-pin',
    body: 'const result = await Promise.resolve(holder); result.current = id;',
    changed: true,
    identity: true,
    priorPrivate: true,
  },
];

describe('native Promise batches retain selected imported holders', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['PROMISE_BATCH_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.expectedPrivate ?? row.changed;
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
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { holder } from '@/viewer-holder';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={holder.current}>{children}</section>;',
        '}',
      ].join('\n'),
      'components/current-viewer.reactive.tsx': [
        "import { holder } from '@/viewer-holder';",
        'export default function CurrentViewer() { return <span>{holder.current}</span>; }',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
      'components/current-viewer.reactive.tsx',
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
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/current-viewer'];
    observations.push({
      name: row.name,
      diagnostics,
      native: witnessed,
      board,
      child,
      refusals: compiled.refusals,
      expectedPrivate,
      nativeChanged: row.changed,
      conservativePrivate: row.conservativePrivate ?? false,
      priorPrivate: row.priorPrivate ?? false,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes: board?.private?.includes('writes between calls') ?? false,
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
    expect({
      shareable: child?.shareable,
      hasReason: typeof child?.unshared === 'string' && child.unshared.length > 0,
    }).toStrictEqual({ shareable: !expectedPrivate, hasReason: expectedPrivate });
  });
});
