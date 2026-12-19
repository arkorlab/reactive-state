import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const BOOT = "export function register() { state.box.viewer = 'boot'; }";
const BOX_BOOT = "export function register() { box.viewer = 'boot'; }";
const CASES = [
  {
    name: 'runtime external import initializes only at startup',
    source: `import state = require('@/viewer-box'); ${BOOT}`,
    shared: true,
  },
  {
    name: 'unread erased import leaves a primitive startup initializer',
    source: `import type hook = require('@/instrumentation-helper'); import { box } from '@/viewer-box'; ${BOX_BOOT}`,
    shared: true,
  },
  {
    name: 'runtime imported callback installer remains a writer root',
    source: `import state = require('@/instrumentation-helper'); ${BOOT}`,
    shared: false,
  },
  {
    name: 'erased callback module is not a runtime writer root',
    source: "import type hook = require('@/instrumentation-helper'); export function register() {}",
    shared: true,
  },
  {
    name: 'ordinary imports retain the startup exception',
    source: `import { box } from '@/viewer-box'; ${BOX_BOOT}`,
    shared: true,
  },
  {
    name: 'mixed request hook keeps the whole instrumentation root',
    source: `import state = require('@/viewer-box'); ${BOOT} export function onRequestError() {}`,
    shared: false,
  },
  {
    name: 'calling a startup helper keeps the conservative lifecycle',
    source:
      "import state = require('@/instrumentation-helper'); export function register() { state.install(); }",
    shared: false,
  },
  {
    name: 'an unused runtime binding performs no register write',
    source: "import state = require('@/viewer-box'); export function register() {}",
    shared: true,
  },
] as const;

/** Preserve accepts external import assignments without changing them into invalid ESNext syntax. */
async function preserveModules(file: string): Promise<void> {
  const config = JSON.parse(await readFile(file, 'utf8')) as {
    compilerOptions: Record<string, unknown>;
  };
  Object.assign(config.compilerOptions, {
    erasableSyntaxOnly: false,
    module: 'preserve',
    moduleResolution: 'bundler',
    noUnusedLocals: false,
  });
  await writeFile(file, JSON.stringify(config));
}

describe('instrumentation startup external import assignments', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async ({ source, shared }) => {
    const app = await application({
      'viewer-box.ts': "export function box() {} box.viewer = '';",
      'instrumentation.ts': source,
      'instrumentation-helper.ts': [
        "import { box } from '@/viewer-box';",
        'export { box };',
        "setInterval(() => { box.viewer = 'later'; }, 1000);",
        "export function install() { setInterval(() => { box.viewer = 'installed'; }, 1000); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    await preserveModules(app.tsconfig);
    const instrumentation = path.join(app.src, 'instrumentation.ts');
    using checker = openTypeScript(app.root);
    using program = checker.createProgram([instrumentation], {
      erasableSyntaxOnly: false,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.Preserve,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      noUnusedLocals: false,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
      verbatimModuleSyntax: true,
    });
    const diagnostics = [
      ...program.getSyntacticDiagnostics(instrumentation),
      ...program.getSemanticDiagnostics(instrumentation),
    ].map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared });
    expect(board?.private !== undefined).toBe(!shared);
    expect(board?.private?.includes('writes between calls') ?? false).toBe(!shared);
  });
});
