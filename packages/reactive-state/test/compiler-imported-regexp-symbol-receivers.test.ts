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
  readonly before?: number;
  readonly after: number;
}

const CASES: readonly Case[] = [
  {
    name: 'named-imported-symbol-match-call',
    called: "match.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'renamed-imported-symbol-match',
    called: "run.call(box.pattern, 'ab');",
    after: 1,
    imports: "import { match as run } from '@/regexp-native';",
  },
  {
    name: 'namespace-imported-symbol-match',
    called: "native.match.call(box.pattern, 'ab');",
    after: 1,
    imports: "import * as native from '@/regexp-native';",
  },
  {
    name: 'local-alias-of-imported-symbol-match',
    called: "const run = match; run.call(box.pattern, 'ab');",
    after: 1,
  },
  {
    name: 'reexported-native-symbol-match',
    called: "run.call(box.pattern, 'ab');",
    after: 1,
    barrel: "export { match as run } from '@/regexp-native';",
    imports: "import { run } from '@/regexp-barrel';",
  },
  {
    name: 'default-imported-native-symbol-match',
    called: "match.call(box.pattern, 'ab');",
    after: 1,
    helper: 'const match = RegExp.prototype[Symbol.match]; export default match;',
    imports: "import match from '@/regexp-native';",
  },
  {
    name: 'imported-symbol-match-apply',
    called: "match.apply(box.pattern, ['ab']);",
    after: 1,
  },
  {
    name: 'reflected-imported-symbol-match',
    called: "Reflect.apply(match, box.pattern, ['ab']);",
    after: 1,
  },
  {
    name: 'invoked-imported-bound-symbol-match',
    called: "const run = match.bind(box.pattern); run('ab');",
    after: 1,
  },
  {
    name: 'named-imported-symbol-replace-call',
    called: "replace.call(box.pattern, 'ab', () => 'x');",
    after: 1,
    imports: "import { replace } from '@/regexp-native';",
  },
  {
    name: 'imported-symbol-replace-apply',
    called: "replace.apply(box.pattern, ['ab', () => 'x']);",
    after: 1,
    imports: "import { replace } from '@/regexp-native';",
  },
  {
    name: 'local-native-symbol-match-alias',
    called: "const run = RegExp.prototype[Symbol.match]; run.call(box.pattern, 'ab');",
    after: 1,
    imports: '',
  },
  {
    name: 'direct-native-symbol-match-receiver',
    called: "RegExp.prototype[Symbol.match].call(box.pattern, 'ab');",
    after: 1,
    imports: '',
  },
  {
    name: 'primed-global-symbol-match-resets-index',
    called: "match.call(box.pattern, 'ab');",
    after: 0,
    before: 1,
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
  },
  {
    name: 'primed-global-symbol-replace-resets-index',
    called: "replace.call(box.pattern, 'ab', () => 'x');",
    after: 0,
    before: 1,
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    imports: "import { replace } from '@/regexp-native';",
  },
  {
    name: 'nonglobal-nonsticky-symbol-match-quiet',
    called: "match.call(box.pattern, 'ab');",
    after: 0,
    holder: 'export function box() {} box.pattern = /./;',
  },
  {
    name: 'nonglobal-nonsticky-symbol-replace-quiet',
    called: "replace.call(box.pattern, 'ab', () => 'x');",
    after: 0,
    holder: 'export function box() {} box.pattern = /./;',
    imports: "import { replace } from '@/regexp-native';",
  },
  {
    name: 'zero-global-invoked-symbol-bind-quiet',
    called: "const run = match.bind(box.pattern); run('ab');",
    after: 0,
    holder: 'export function box() {} box.pattern = /./g;',
  },
];

/** Borrowed native callables preserve the imported receiver that retains a global or sticky index. */
/**
 * Rows Node shows quiet that the compile refuses all the same. Known precision gap: a native
 * method is borrowed with a retained pattern as its receiver, `const run = match.bind(box.pattern)`,
 * and the compile counts the receiver as written where the bound function is called.
 */
const REFUSED_ANYWAY: ReadonlySet<string> = new Set(['zero-global-invoked-symbol-bind-quiet']);

describe('imported RegExp symbol aliases retain actual protocol receiver writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['IMPORTED_REGEXP_SYMBOL_RECEIVER_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', row.holder ?? 'export function box() {} box.pattern = /./y;'],
      [
        'regexp-native.ts',
        row.helper ??
          'export const match = RegExp.prototype[Symbol.match]; export const replace = RegExp.prototype[Symbol.replace]; export const search = RegExp.prototype[Symbol.search]; export const split = RegExp.prototype[Symbol.split]; export const matchAll = RegExp.prototype[Symbol.matchAll];',
      ],
      ...(row.barrel === undefined ? [] : [['regexp-barrel.ts', row.barrel] as const]),
      [
        'viewer-store.ts',
        [
          "import { box } from '@/viewer-box';",
          row.imports ?? "import { match } from '@/regexp-native';",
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

    expect(witnessed).toStrictEqual({ before: row.before ?? 0, after: row.after });

    const privateExpected = (row.before ?? 0) !== row.after || REFUSED_ANYWAY.has(row.name);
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
      expectedInitialIndex: row.before ?? 0,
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
