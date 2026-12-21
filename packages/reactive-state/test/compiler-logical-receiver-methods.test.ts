import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const WRITER = "class Box { viewer = ''; remember(id: string) { this.viewer = id; } }";
const LITERAL = "{ viewer: '', remember(id: string) { this.viewer = id; } }";
const QUIET = "class Quiet { viewer = ''; remember(_id: string) {} }";
const CASES = [
  {
    name: 'nullish source class fallback',
    source: `${WRITER} const boxes: Box[] = []; export const box = boxes[0] ?? new Box();`,
    shared: false,
  },
  {
    name: 'logical or source object fallback',
    source: `const boxes: { viewer: string; remember(id: string): void }[] = []; export const box = boxes[0] || ${LITERAL};`,
    shared: false,
  },
  {
    name: 'logical and source class receiver',
    source: `${WRITER} const first = new Box(); export const box = first && new Box();`,
    shared: false,
  },
  {
    name: 'nullish imported class fallback',
    source:
      "import { Box } from '@/box-class'; const boxes: Box[] = []; export const box = boxes[0] ?? new Box();",
    shared: false,
  },
  {
    name: 'nested selected nullish receiver',
    source: `${WRITER} const boxes: Box[] = []; export const box = { selected: boxes[0] ?? new Box() };`,
    selected: 'box.selected',
    shared: false,
  },
  {
    name: 'whole alias of logical receiver',
    source: `${WRITER} const boxes: Box[] = []; const chosen = boxes[0] || new Box(); export const box = chosen;`,
    shared: false,
  },
  {
    name: 'source writer on logical left',
    source: `${WRITER} ${QUIET} const first = new Box(); export const box = first || new Quiet();`,
    shared: false,
  },
  {
    name: 'direct source receiver remains a write',
    source: `${WRITER} export const box = new Box();`,
    shared: false,
  },
  {
    name: 'conditional receiver remains a write',
    source: `${WRITER} export const box = true ? new Box() : new Box();`,
    shared: false,
  },
  {
    name: 'attached binding method remains a write',
    source: `${QUIET} const boxes: Quiet[] = []; export const box = boxes[0] || new Quiet(); box.remember = function (id: string) { this.viewer = id; };`,
    shared: false,
  },
] as const;

/** Written logical alternatives retain source method candidates at the selected receiver path. */
describe('logical source receiver methods', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const selected = 'selected' in item ? item.selected : 'box';
    const call = 'read' in item ? `void ${selected}.viewer` : `${selected}.remember('private')`;
    const app = await application({
      'box-class.ts': `export ${WRITER}`,
      'viewer-box.ts': item.source,
      'viewer-store.ts': `import { box } from '@/viewer-box'; export function rememberViewer() { ${call}; }`,
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; ",
        'export default function Layout({children}: {children: ReactNode}) { return <section data-viewer={',
        `${selected}.viewer}`,
        '>{children}</section>; }',
      ].join(''),
    });
    apps.push(app);
    const files = ['box-class.ts', 'viewer-box.ts', 'viewer-store.ts'].map((file) =>
      path.join(app.src, file),
    );
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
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

    expect(board).toMatchObject({ shared: item.shared });
    expect(board?.private !== undefined).toBe(!item.shared);
  });
});
