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
  readonly called: string;
  readonly effect: 'random' | 'encoded' | 'viewer' | 'quiet';
}
interface Witness {
  readonly before: { readonly viewer: string; readonly bytes: readonly number[] };
  readonly after: { readonly viewer: string; readonly bytes: readonly number[] };
}
const BYTES = 64;
const ENCODED = [...new TextEncoder().encode('private')];
const CASES: readonly Case[] = [
  {
    name: 'native crypto expands its fully bound tuple',
    called: 'crypto.getRandomValues.bind(...([crypto, box.bytes] as const))()',
    effect: 'random',
  },
  {
    name: 'a saved crypto binding keeps the tuple destination',
    called:
      'const tuple = [crypto, box.bytes] as const; const fill = crypto.getRandomValues.bind(...tuple); fill()',
    effect: 'random',
  },
  {
    name: 'a native crypto alias keeps expanded bound positions',
    called: 'const fill = crypto.getRandomValues; fill.bind(...([crypto, box.bytes] as const))()',
    effect: 'random',
  },
  {
    name: 'a native encoder prototype keeps its tuple destination',
    called:
      'TextEncoder.prototype.encodeInto.bind(...([new TextEncoder(), id, box.bytes] as const))()',
    effect: 'encoded',
  },
  {
    name: 'an encoder instance keeps the expanded destination',
    called:
      'const encoder = new TextEncoder(); encoder.encodeInto.bind(...([encoder, id, box.bytes] as const))()',
    effect: 'encoded',
  },
  {
    name: 'native assign keeps its captured tuple target',
    called: 'Object.assign.bind(...([undefined, box, { viewer: id }] as const))()',
    effect: 'viewer',
  },
  {
    name: 'a partial assign tuple precedes runtime arguments',
    called:
      'const assign = Object.assign.bind(...([undefined, box] as const)); assign({ viewer: id })',
    effect: 'viewer',
  },
  {
    name: 'partial encoder captures precede its runtime destination',
    called:
      'const encode = TextEncoder.prototype.encodeInto.bind(...([new TextEncoder(), id] as const)); encode(box.bytes)',
    effect: 'encoded',
  },
  {
    name: 'native Reflect set keeps its bound fourth receiver',
    called: "Reflect.set.bind(...([Reflect, {}, 'viewer', id, box] as const))()",
    effect: 'viewer',
  },
  {
    name: 'ordinary nonspread crypto binding retains its existing write',
    called: 'crypto.getRandomValues.bind(crypto, box.bytes)()',
    effect: 'random',
  },
  {
    name: 'a lexical crypto shadow keeps its quiet source method',
    called:
      'const crypto = { getRandomValues(destination: Uint8Array) { return destination; } }; crypto.getRandomValues.bind(...([crypto, box.bytes] as const))()',
    effect: 'quiet',
  },
  {
    name: 'a source owned encoder keeps its readonly method',
    called:
      'const encoder = { encodeInto(_input: string, _destination: Uint8Array) { return { read: 0, written: 0 }; } }; encoder.encodeInto.bind(...([encoder, id, box.bytes] as const))()',
    effect: 'quiet',
  },
  {
    name: 'a known bound target survives a later unknown spread',
    called:
      'function tail(): [] { return []; } const assign = Object.assign.bind(...([undefined, box] as const), ...tail()); assign({ viewer: id })',
    effect: 'viewer',
  },
];

/** Full native crypto storage is observed; deterministic assign/encoder siblings prove positions too. */
function nativeMatches(effect: Case['effect'], witnessed: Witness): boolean {
  const { after, before } = witnessed;
  if (effect === 'random')
    return (
      after.viewer === '' &&
      after.bytes.length === BYTES &&
      after.bytes.some((value, index) => value !== before.bytes[index])
    );
  if (effect === 'viewer')
    return after.viewer === 'private' && after.bytes.every((value) => value === 0);
  const expected = effect === 'encoded' ? ENCODED : [];
  return (
    after.viewer === '' &&
    after.bytes.length === BYTES &&
    after.bytes.every((value, index) => value === (expected[index] ?? 0))
  );
}

/** The bind receiver consumes one expanded runtime value, rather than one written spread node. */
/**
 * Rows Node shows quiet that the compile refuses all the same. Known precision gap: a lexical
 * object takes the place of the platform's `crypto` or `TextEncoder` and its method is bound with
 * a spread tuple (`bind(...([crypto, box.bytes] as const))`), which the compile cannot place.
 */
const REFUSED_ANYWAY: ReadonlySet<string> = new Set([
  'a lexical crypto shadow keeps its quiet source method',
  'a source owned encoder keeps its readonly method',
]);

describe('bound native tuple spreads retain writable arguments', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['BOUND_NATIVE_SPREAD_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder = `export function box() {} box.viewer = ''; box.bytes = new Uint8Array(${BYTES});`;
    const app = await application({
      'viewer-box.ts': holder,
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        `export function rememberViewer(id: string) { ${row.called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export function GET() { rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer} data-bytes={String(box.bytes)}>{children}</section>;',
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

    const nativeSource = `${holder.replaceAll('export ', '')} function rememberViewer(id: string) { ${row.called}; } const before = { viewer: box.viewer, bytes: [...box.bytes] }; rememberViewer('private'); console.log(JSON.stringify({ before, after: { viewer: box.viewer, bytes: [...box.bytes] } }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as Witness;

    expect(witnessed.before).toStrictEqual({
      viewer: '',
      bytes: Array.from({ length: BYTES }, () => 0),
    });
    expect(nativeMatches(row.effect, witnessed)).toBe(true);

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    const expectedShared = row.effect === 'quiet' && !REFUSED_ANYWAY.has(row.name);
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      nativeEffect: row.effect,
      refusals: done.refusals,
      board,
      expectedShared,
    });

    expect(board).toBeDefined();
    expect(board?.shared).toBe(expectedShared);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(!expectedShared);
  });
});
