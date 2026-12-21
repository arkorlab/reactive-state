import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CLASSES = `class Box {
  viewer = '';
  /** @param {string} id */
  remember(id) { this.viewer = id; }
}
class Quiet {
  viewer = '';
  /** @param {string} _id */
  remember(_id) {}
}`;
const CASES = [
  {
    name: 'named own instance remains private',
    publication: 'exports.box = new Box();',
    global: 'exports',
  },
  {
    name: 'whole own instance remains private',
    publication: 'module.exports = new Box();',
    selected: '',
    global: 'module',
  },
] as const;

/** CommonJS own-instance reader globals retain their existing private admission boundary. */
describe('commonjs own-instance reader boundary', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const selected = 'selected' in item ? item.selected : 'box';
    const receiver = selected === '' ? 'holder' : `holder.${selected}`;
    const call = `${receiver}.remember('private');`;
    const app = await application({
      'viewer-holder.cjs': `${CLASSES} ${item.publication}`,
      'viewer-store.ts': `const holder = require('@/viewer-holder.cjs'); export function rememberViewer() { ${call} }`,
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react'; import holder from '@/viewer-holder.cjs';",
        'export default function Layout({children}: {children:ReactNode}) { return <section data-viewer={',
        `${receiver}.viewer}`,
        '>{children}</section>; }',
      ].join('\n'),
    });
    apps.push(app);
    const files = ['viewer-holder.cjs', 'viewer-store.ts'].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      allowJs: true,
      checkJs: true,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.Preserve,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      noUnusedLocals: false,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: ['node'],
      verbatimModuleSyntax: true,
    });
    const diagnostics = files
      .flatMap((file) => {
        const syntactic = program.getSyntacticDiagnostics(file);
        const semantic = program.getSemanticDiagnostics(file);
        return [...syntactic, ...semantic];
      })
      .map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({
      shared: false,
      private: expect.stringContaining(`reads \`${item.global}\`, an input nothing tracks`),
    });
  });
});
