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
  readonly called: string;
  readonly changed: boolean;
  readonly holder?: string;
  readonly bodyless?: boolean;
  readonly priorPrivate?: boolean;
  readonly conservativePrivate?: boolean;
  /** Known limit: the case replaces `bind` of a global constructor, so the compile refuses the route as a read of it. */
  readonly retainedGlobal?: boolean;
}

/** Native construction transfers the original body synchronously; an unused bind transfers none. */
const CASES: readonly Case[] = [
  {
    name: 'reported-captured-request-input',
    called: 'const Copy = Request.bind(undefined, box.request); void new Copy();',
    changed: true,
  },
  {
    name: 'native-constructor-alias-bound-input',
    called:
      'const Native = Request; const Copy = Native.bind(undefined, box.request); void new Copy();',
    changed: true,
  },
  {
    name: 'receiver-only-binding-supplied-input',
    called: 'const Copy = Request.bind(undefined); void new Copy(box.request);',
    changed: true,
  },
  {
    name: 'captured-input-later-init-argument',
    called: "const Copy = Request.bind(undefined, box.request); void new Copy({ method: 'POST' });",
    changed: true,
  },
  {
    name: 'captured-input-undefined-init-body',
    called:
      'const Copy = Request.bind(undefined, box.request, { body: undefined }); void new Copy();',
    changed: true,
  },
  {
    name: 'direct-request-existing-private-pin',
    called: 'void new Request(box.request);',
    changed: true,
    priorPrivate: true,
  },
  {
    name: 'later-literal-replacement-wrapper-conservative',
    called:
      "const Copy = Request.bind(undefined, box.request); void new Copy({ body: 'replacement' });",
    changed: false,
    conservativePrivate: true,
  },
  {
    name: 'captured-literal-replacement-wrapper-conservative',
    called:
      "const Copy = Request.bind(undefined, box.request, { body: 'replacement' }); void new Copy();",
    changed: false,
    conservativePrivate: true,
  },
  {
    // Known precision gap: the lexical class `Request` is no native; the compile reads the bound
    // construction as one that may write what it is handed and refuses the route (`writes between
    // calls`).
    name: 'lexical-request-constructor-quiet',
    called:
      'class Request { constructor(_input: unknown) {} } const Copy = Request.bind(undefined, box.request); void new Copy();',
    changed: false,
    conservativePrivate: true,
  },
  {
    name: 'uncertain-captured-native-prefix-retains-input',
    called:
      'const Native = Request as unknown as new (...args: unknown[]) => Request; function prefix(): unknown[] { return []; } const Copy = Native.bind(undefined, ...prefix(), box.request); void new Copy();',
    changed: true,
  },
  {
    name: 'mutable-tuple-keeps-original-captured-input',
    called:
      "const args: [RequestInfo | URL, RequestInit?] = [box.request]; const Copy = Request.bind(undefined, ...args); args[0] = 'https://example.test/'; void new Copy();",
    changed: true,
  },
  {
    name: 'whole-bound-constructor-alias-retains-input',
    called:
      'const Bound = Request.bind(undefined, box.request); const Copy = Bound; void new Copy();',
    changed: true,
  },
];

/** Bodyless inputs have no lock; literal replacement wrappers retain the existing conservative policy. */
function expectedNative(row: Case): unknown {
  const before = { used: false, locked: row.bodyless === true ? null : false };
  const after = row.changed ? { used: true, locked: true } : before;
  return { before, immediate: after, after };
}

describe('bound Request inputs retain native body writes and shared children', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['BOUND_REQUEST_INPUT_CHILD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.changed || row.conservativePrivate === true;
    const holder =
      row.holder ??
      "export function box() {} box.request = new Request('https://example.test/', { method: 'POST', body: 'x' });";
    const modules: readonly (readonly [string, string])[] = [
      ['viewer-box.ts', holder],
      [
        'viewer-store.ts',
        [
          "'use server';",
          "import { box } from '@/viewer-box';",
          `export async function copyRequest(): Promise<void> { ${row.called}; }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/copy-request/route.ts': [
        "import { copyRequest } from '@/viewer-store';",
        'export async function GET() { await copyRequest(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-used={String(box.request.bodyUsed)}>{children}</section>;',
        '}',
      ].join('\n'),
      'components/request-used.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function RequestUsed() { return <p>{String(box.request.bodyUsed)}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/copy-request/route.ts',
      'app/boards/layout.tsx',
      'components/request-used.reactive.tsx',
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
        "const { box } = await import(urls.get('@/viewer-box'));",
        "const { copyRequest } = await import(urls.get('@/viewer-store'));",
        'const state = () => ({ used: box.request.bodyUsed, locked: box.request.body?.locked ?? null });',
        'const before = state();',
        'const pending = copyRequest();',
        'const immediate = state();',
        'await pending;',
        'console.log(JSON.stringify({ before, immediate, after: state() }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual(expectedNative(row));

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = compiled.manifest?.components['components/request-used'];
    observations.push({
      name: row.name,
      diagnostics,
      native: witnessed,
      board,
      child,
      refusals: compiled.refusals,
      expectedPrivate,
      nativeChanged: row.changed,
      priorPrivate: row.priorPrivate ?? false,
      conservativePrivate: row.conservativePrivate ?? false,
    });

    expect(compiled.refusals).toStrictEqual([]);

    const refused = expectedPrivate || row.retainedGlobal === true;

    expect({
      shared: board?.shared,
      writes: /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    }).toStrictEqual({ shared: !refused, writes: expectedPrivate });
    expect({
      shareable: child?.shareable,
      hasReason: typeof child?.unshared === 'string' && child.unshared.length > 0,
    }).toStrictEqual({ shareable: !refused, hasReason: refused });
  });
});
