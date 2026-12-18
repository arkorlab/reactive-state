/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- These template literals are compiled JSX source. */
import { rm } from 'node:fs/promises';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import {
  application,
  type Application,
  compiledApp,
  refusalOf,
  removed,
} from './fixtures/application.ts';

/** A guarded page must associate every runtime root, without treating an unused binding as a render. */
const PAGE = 'app/private/[projectId]/page.tsx';
const GUARD = `import { requireUser, type RouteMiddleware } from '@arkorlab/reactive-state/server';
export default (async (_context, next) => {
  await requireUser();
  return next();
}) satisfies RouteMiddleware;
`;
const ROOT = '@/components/public-board.reactive';

/** An unsupported root render must be refused rather than silently left without its route guard. */
function rendering(loaded: string, tag = 'Root'): string {
  return `${loaded}
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return projectId.length > 0 && <${tag} projectId={projectId} />;
}
`;
}

/** A plain page can retain a module's evaluation without rendering its unused component value. */
function plain(imported: string, before = ''): string {
  return `${imported}
${before}
export default function Page() { return <p>ordinary page</p>; }
`;
}

describe('runtime root imports of an unregistered guarded page', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const app of apps) await removed(app);
  });

  async function compile(text: string, files: Readonly<Record<string, string>> = {}) {
    const app = await application({ [PAGE]: text, 'app/private/middleware.ts': GUARD, ...files });
    apps.push(app);
    await rm(path.join(app.src, 'app/boards'), { recursive: true });
    return compiledApp(app, api);
  }

  it.each([
    ['a direct CommonJS default', rendering(`const Root = require('${ROOT}').default;`)],
    ['a destructured CommonJS default', rendering(`const { default: Root } = require('${ROOT}');`)],
    ['a template-literal CommonJS load', rendering(`const Root = require(\`${ROOT}\`).default;`)],
    [
      'a transitive CommonJS wrapper',
      rendering("const Root = require('@/controls/board-frame').default;"),
    ],
  ])('refuses an unassociated root loaded through %s', async (_what, text) => {
    const compiled = await compile(text, {
      'controls/board-frame.tsx': `import Board from '${ROOT}';
export default function Frame({ projectId }: { projectId: string }) {
  return <Board projectId={projectId} />;
}
`,
    });

    expect(refusalOf(compiled).reason).toContain(
      'the guard would be left out where the root renders',
    );
  });

  it.each([
    ['a default import', plain(`import Root from '${ROOT}';`)],
    ['a named default import', plain(`import { default as Root } from '${ROOT}';`)],
    ['a namespace import', plain(`import * as Root from '${ROOT}';`)],
    [
      'a type-position read',
      plain(`import Root from '${ROOT}';`, 'type Props = Parameters<typeof Root>[0];'),
    ],
    [
      'a shadowed runtime name',
      plain(`import Root from '${ROOT}';`, 'function local(Root: string) { return Root; }'),
    ],
    ['an unused wrapper import', plain("import Root from '@/controls/board-frame';")],
    ['a voided binding', plain(`import Root from '${ROOT}';`, 'void Root;')],
    ['a parenthesized voided binding', plain(`import Root from '${ROOT}';`, 'void (Root);')],
    ['a voided asserted binding', plain(`import Root from '${ROOT}';`, 'void (Root as unknown);')],
    ['a discarded expression', plain(`import Root from '${ROOT}';`, 'Root;')],
    ['a discarded comma operand', plain(`import Root from '${ROOT}';`, '(Root, 0);')],
    ['a voided final comma operand', plain(`import Root from '${ROOT}';`, 'void (0, Root);')],
  ])('accepts a plain guarded page with %s', async (_what, text) => {
    const compiled = await compile(text, {
      'controls/board-frame.tsx': `import Board from '${ROOT}';
export default function Frame({ projectId }: { projectId: string }) {
  return <Board projectId={projectId} />;
}
`,
    });

    expect(compiled.refusals).toStrictEqual([]);
  });

  it.each([
    ['a default root', rendering(`import Root from '${ROOT}';`)],
    ['a namespace root', rendering(`import * as Root from '${ROOT}';`, 'Root.default')],
  ])('still refuses a rendered value from %s', async (_what, text) => {
    expect(refusalOf(await compile(text)).reason).toContain(
      'the guard would be left out where the root renders',
    );
  });

  it.each([
    ['an invoked root', "void Root({ projectId: 'p1' });"],
    ['a handed-on value', 'function handOn(value: unknown) { return value; } void handOn(Root);'],
    ['an assigned value', 'let held: unknown; void (held = Root);'],
  ])('keeps conservative association for %s', async (_what, read) => {
    const compiled = await compile(plain(`import Root from '${ROOT}';`, read));

    expect(refusalOf(compiled).reason).toContain(
      'the guard would be left out where the root renders',
    );
  });

  it('does not follow an application-defined require', async () => {
    const compiled = await compile(
      rendering(`function require(_name: string) {
  return { default: function Plain({ projectId }: { projectId: string }) { return <p>{projectId}</p>; } };
}
const Root = require('${ROOT}').default;`),
    );

    expect(compiled.refusals).toStrictEqual([]);
  });
});
