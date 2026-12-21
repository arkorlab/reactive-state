import { rm } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { application, refusalOf } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const ROOT = '@/components/public-board.reactive';
const PAGE = 'app/private/[projectId]/page.tsx';
const PLAIN = 'export default function Page() { return <p>ordinary</p>; }';
const GUARD = [
  "import { requireUser, type RouteMiddleware } from '@arkorlab/reactive-state/server';",
  'export default (async (_context, next) => {',
  '  await requireUser(); return next();',
  '}) satisfies RouteMiddleware;',
].join('\n');

function rendered(imported: string, tag: string): string {
  return [
    imported,
    'export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {',
    '  const { projectId } = await params;',
    // eslint-disable-next-line unicorn/no-incorrect-template-string-interpolation -- JSX source keeps its runtime prop expression.
    `  return projectId.length > 0 && <${tag} projectId={projectId} />;`,
    '}',
  ].join('\n');
}

const REJECTED = [
  {
    name: 'a runtime import assignment of the root namespace',
    page: rendered(`import Root = require('${ROOT}');`, 'Root.default'),
  },
  {
    name: 'a runtime import assignment of an ordinary wrapper',
    page: rendered("import Body = require('@/page-body');", 'Body.default'),
  },
  {
    name: 'an existing internal namespace alias',
    page: rendered(`import * as roots from '${ROOT}'; import Root = roots.default;`, 'Root'),
  },
  { name: 'a default page re-export', page: "export { default } from '@/page-body';" },
  {
    name: 'a named page re-exported as default',
    page: "export { Body as default } from '@/page-body';",
  },
  { name: 'a transitive default page re-export', page: "export { default } from '@/page-middle';" },
  {
    name: 'a helper re-export beside its own plain page',
    page: `export { default as Helper } from '@/page-body'; ${PLAIN}`,
  },
];

const ACCEPTED = [
  {
    name: 'an unread runtime import assignment',
    page: `import Root = require('${ROOT}'); ${PLAIN}`,
  },
  {
    name: 'an erased import assignment',
    page: `import type Root = require('${ROOT}'); type Props = typeof Root; ${PLAIN}`,
  },
  {
    name: 'a discarded runtime import assignment',
    page: `import Root = require('${ROOT}'); void Root; ${PLAIN}`,
  },
  {
    name: 'an imported name shadowed in another function',
    page: `import Root = require('${ROOT}'); function quiet(Root: string) { return Root; } ${PLAIN}`,
  },
  { name: 'an ordinary default page re-export', page: "export { default } from '@/page-plain';" },
  { name: 'an erased page re-export', page: `export type { Props } from '@/page-body'; ${PLAIN}` },
];

const BODY = [
  `import Root from '${ROOT}';`,
  'export type Props = { projectId: string };',
  'export async function Body({ params }: { params: Promise<Props> }) {',
  '  const { projectId } = await params;',
  '  return projectId.length > 0 && <Root projectId={projectId} />;',
  '}',
  'export default Body;',
].join('\n');

describe('guarded page module associations', () => {
  const { apps, compile } = compilerApplications();

  async function compiled(page: string) {
    const app = await application({
      [PAGE]: page,
      'app/private/middleware.ts': GUARD,
      'page-body.tsx': BODY,
      'page-middle.ts': "export { default } from '@/page-body';",
      'page-plain.tsx': PLAIN,
    });
    apps.push(app);
    await rm(path.join(app.src, 'app/boards'), { recursive: true });
    return compile(app);
  }

  it.each(REJECTED)('refuses $name without a route association', async ({ page }) => {
    expect(refusalOf(await compiled(page)).reason).toContain(
      'the guard would be left out where the root renders',
    );
  });

  it.each(ACCEPTED)('preserves $name', async ({ page }) => {
    expect((await compiled(page)).refusals).toStrictEqual([]);
  });
});
