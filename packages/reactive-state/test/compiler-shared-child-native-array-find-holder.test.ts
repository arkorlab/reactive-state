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

/** Native predicate selectors retain possible original elements without executing application predicates. */
const CASES: readonly Case[] = [
  {
    name: 'reported-native-find-retains-holder',
    body: 'const result = [holder].find(() => true)!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'native-find-last-retains-holder',
    body: "const result = [{current:''}, holder].findLast(() => true)!; result.current = id;",
    changed: true,
    identity: true,
  },
  {
    name: 'constant-array-alias-find-retains-holder',
    body: 'const list = [holder]; const result = list.find(() => true)!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'find-selected-element-member-retains-holder',
    body: 'const result = [{kept:holder}].find(() => true)!.kept; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'awaited-find-selected-promise-retains-holder',
    body: 'const result = (await [Promise.resolve(holder)].find(() => true))!; result.current = id;',
    changed: true,
    identity: true,
  },
  {
    name: 'existing-direct-array-index-private-pin',
    body: 'const result = [holder][0]!; result.current = id;',
    changed: true,
    identity: true,
    priorPrivate: true,
  },
  {
    name: 'find-all-fresh-source-elements-quiet',
    body: "const result = [{current:''}].find(() => true)!; result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'find-selected-holder-readonly-quiet',
    body: 'const result = [holder].find(() => true)!; void result.current;',
    changed: false,
    identity: true,
  },
  {
    name: 'lexical-native-array-name-shadow-keeps-fresh-return',
    body: "const Array = {prototype:{find(_predicate:unknown){return {current:''};}}}; const result = Array.prototype.find.call([holder], () => true); result.current = id;",
    changed: false,
    identity: false,
  },
  {
    name: 'find-primitive-boxing-keeps-fresh-copy-quiet',
    body: 'const result = Object([holder.primitive].find(() => true)) as {current?:string}; result.current = id;',
    changed: false,
    identity: false,
  },
  {
    name: 'conditional-native-no-match-retains-possible-holder-policy',
    body: "const result = [holder].find(() => id.length === 0) ?? {current:''}; result.current = id;",
    changed: false,
    identity: false,
    expectedPrivate: true,
    conservativePrivate: true,
  },
];

describe('native array find selections retain imported holders', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['ARRAY_FIND_CHILD_OBSERVATIONS'];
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
