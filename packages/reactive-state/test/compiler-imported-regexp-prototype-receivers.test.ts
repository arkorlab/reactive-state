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
  readonly holder?: string;
  readonly helper?: string;
  readonly imports?: string;
  readonly barrel?: string;
  readonly called: string;
  readonly after: number;
}

const CASES: readonly Case[] = [
  {
    name: 'named-imported-exec-call',
    called: "exec.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'renamed-imported-exec-call',
    imports: "import { exec as run } from '@/regexp-native';",
    called: "run.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'namespace-imported-exec-call',
    imports: "import * as native from '@/regexp-native';",
    called: "native.exec.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'local-alias-of-imported-exec',
    called: "const run = exec; run.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'reexported-native-exec',
    barrel: "export { exec } from '@/regexp-native';",
    imports: "import { exec } from '@/regexp-barrel';",
    called: "exec.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'default-imported-native-exec',
    helper: 'const exec = RegExp.prototype.exec; export default exec;',
    imports: "import exec from '@/regexp-native';",
    called: "exec.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'imported-exec-apply',
    called: "exec.apply(box.pattern, ['ab']);",
    after: 1,
  },
  {
    name: 'reflected-imported-exec',
    called: "Reflect.apply(exec, box.pattern, ['ab']);",
    after: 1,
  },
  {
    name: 'invoked-imported-bound-exec',
    called: "const run = exec.bind(box.pattern); run('ab');",
    after: 1,
  },
  {
    name: 'imported-native-test-call',
    imports: "import { test } from '@/regexp-native';",
    called: "test.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'imported-native-sticky-test',
    holder: 'export function box() {} box.pattern = /./y;',
    imports: "import { test } from '@/regexp-native';",
    called: "test.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'direct-native-exec-imported-receiver',
    imports: '',
    called: "RegExp.prototype.exec.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'nonglobal-nonsticky-native-exec-quiet',
    holder: 'export function box() {} box.pattern = /./;',
    called: "exec.call(box.pattern, 'ab');",
    after: 0,
  },
];

/** Borrowed native callables preserve the imported receiver that retains a global or sticky index. */
describe('imported RegExp prototype aliases retain their actual receiver writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['IMPORTED_REGEXP_RECEIVER_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', row.holder ?? 'export function box() {} box.pattern = /./g;'],
      [
        'regexp-native.ts',
        row.helper ??
          'export const exec = RegExp.prototype.exec; export const test = RegExp.prototype.test; export const text = RegExp.prototype.toString;',
      ],
      ...(row.barrel === undefined ? [] : [['regexp-barrel.ts', row.barrel] as const]),
      [
        'viewer-store.ts',
        [
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { exec } from '@/regexp-native';",
          `export function rememberViewer() { ${row.called} }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-index={String(box.pattern.lastIndex)}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([file]) => file),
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
      noPropertyAccessFromIndexSignature: true,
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
        "const { box } = await import(urls.get('@/viewer-box'));",
        "const { rememberViewer } = await import(urls.get('@/viewer-store'));",
        'const before = box.pattern.lastIndex;',
        'rememberViewer();',
        'console.log(JSON.stringify({ before, after: box.pattern.lastIndex }));',
      ].join('\n'),
      app.root,
    );

    expect(native.error).toBeUndefined();
    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: number;
      readonly after: number;
    };

    expect(witnessed).toStrictEqual({ before: 0, after: row.after });

    const privateExpected = row.after !== 0;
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
      expectedInitialIndex: 0,
      expectedFinalIndex: row.after,
      expectedShared: !privateExpected,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(board).toBeDefined();
    expect(board?.shared).toBe(!privateExpected);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(privateExpected);
  });
});
