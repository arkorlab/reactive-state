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
  readonly holder: string;
  readonly called: string;
  readonly startup: string;
  readonly initial: number;
  readonly after: number;
  readonly shared: boolean;
  /**
   * The module the board's layout imports beside the box, where the row's startup write is to load
   * with the board: one a module the board does not import makes is the request's for itself.
   */
  readonly loads?: string;
}

const CASES: readonly Case[] = [
  {
    name: 'primed-global-symbol-match',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "box.pattern[Symbol.match]('ab');",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-symbol-replace',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "box.pattern[Symbol.replace]('ab', 'x');",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-text-match',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "'ab'.match(box.pattern);",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-text-replace',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "'ab'.replace(box.pattern, 'x');",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-text-replace-all',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "'ab'.replaceAll(box.pattern, 'x');",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-native-call-match',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "String.prototype.match.call('ab', box.pattern);",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-reflect-replace',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "Reflect.apply(String.prototype.replace, 'ab', [box.pattern, 'x']);",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-whole-text-alias',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "const text = 'ab'; text.match(box.pattern);",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-invoked-bound-match',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "const match = String.prototype.match.bind('ab'); match(box.pattern);",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-pattern-alias',
    holder:
      'const pattern = /./g; pattern.lastIndex = 1; export function box() {} box.pattern = pattern;',
    called: "'ab'.match(box.pattern);",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-construction',
    holder:
      "export function box() {} box.pattern = new RegExp('.', 'g'); box.pattern.lastIndex = 1;",
    called: "'ab'.replace(box.pattern, 'x');",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-global-sticky-match',
    holder: 'export function box() {} box.pattern = /./gy; box.pattern.lastIndex = 1;',
    called: "'ab'.match(box.pattern);",
    initial: 1,
    after: 0,
    shared: false,
    startup: '',
  },
  {
    name: 'primed-nonglobal-nonsticky-quiet',
    holder: 'export function box() {} box.pattern = /./; box.pattern.lastIndex = 1;',
    called: "'ab'.match(box.pattern);",
    initial: 1,
    after: 1,
    shared: true,
    startup: '',
  },
  {
    name: 'sticky-symbol-prior-private-pin',
    holder: 'export function box() {} box.pattern = /./y; box.pattern.lastIndex = 0;',
    called: "box.pattern[Symbol.match]('ab');",
    initial: 0,
    after: 1,
    shared: false,
    startup: '',
  },
  {
    name: 'global-exec-prior-private-pin',
    holder: 'export function box() {} box.pattern = /./g; box.pattern.lastIndex = 1;',
    called: "box.pattern.exec('ab');",
    initial: 1,
    after: 2,
    shared: false,
    startup: '',
  },
  {
    name: 'foreign-startup-primes-global-index',
    holder: 'export function box() {} box.pattern = /./g;',
    called: "'ab'.match(box.pattern);",
    initial: 1,
    after: 0,
    shared: false,
    startup: 'box.pattern.lastIndex = 1;',
  },
];

/** A native match changes a retained index only where the original pattern keeps that index. */
describe('global pattern resets retain primed imported indices', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['PRIMED_GLOBAL_REGEXP_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', row.holder],
      [
        'viewer-store.ts',
        [
          "import { box } from '@/viewer-box';",
          row.startup,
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
        ...(row.loads === undefined ? [] : [`import '${row.loads}';`]),
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-index={String(box.pattern.lastIndex)}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      'viewer-box.ts',
      'viewer-store.ts',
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

    expect(witnessed).toStrictEqual({ before: row.initial, after: row.after });

    const privateExpected = !row.shared;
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
      expectedInitialIndex: row.initial,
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
