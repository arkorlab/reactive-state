import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A named runtime import still evaluates when no extracted part reads its binding. */
const CASES = [
  {
    id: 'unused named initialization',
    imported: "import { unused } from '@/initialize';",
    refused: true,
  },
  {
    id: 'unused default initialization',
    imported: "import unused from '@/initialize';",
    refused: true,
  },
  {
    id: 'unused namespace initialization',
    imported: "import * as unused from '@/initialize';",
    refused: true,
  },
  {
    id: 'unused inline type initialization',
    imported: "import { type Shape } from '@/initialize';",
    refused: true,
  },
  { id: 'erased import', imported: "import type { Shape } from '@/initialize';", refused: false },
  {
    id: 'selected same-module alias',
    imported: "import { unused, check } from '@/initialize';",
    extra: 'check();',
    refused: false,
  },
  {
    id: 'selected same-file other specifier',
    imported: "import { unused } from '@/initialize'; import { check } from '@/initialize.ts';",
    extra: 'check();',
    refused: false,
  },
  {
    id: 'an erased selected name does not evaluate',
    imported: "import { unused } from '@/initialize'; import type { Shape } from '@/initialize';",
    extra: 'const typed: Shape = {}; void typed;',
    refused: true,
  },
  {
    id: 'no extracted part retains initialization',
    imported: "import { unused } from '@/initialize';",
    empty: true,
    refused: true,
  },
  {
    id: 'an unused context annotation does not evaluate',
    imported: "import { Startup } from '@/initialize';",
    parameters: '_context: Startup, next',
    empty: true,
    refused: true,
  },
  {
    id: 'a retained guard context keeps its runtime type import',
    imported: "import { Startup } from '@/initialize';",
    parameters: 'context: Startup, next',
    extra: "if (!context.params.projectId) return new Response('denied', { status: 403 });",
    refused: false,
  },
  {
    id: 'a retained envelope context keeps its runtime type import',
    imported: "import { Startup } from '@/initialize';",
    parameters: 'context: Startup, next',
    extra: 'const requestUrl = context.request.url;',
    refused: false,
  },
] as const;

describe('module evaluation of unread middleware imports', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$id', async (row) => {
    const app = await application({
      'initialize.ts': [
        "import { state } from '@/initialized';",
        'state.ready = true;',
        'export const unused = 0;',
        'export default unused;',
        'export interface Shape {}',
        'export function check() {}',
        'export class Startup { declare params: { projectId: string }; declare request: Request; }',
      ].join('\n'),
      'initialized.ts': 'export const state = { ready: false };',
      'app/boards/[projectId]/middleware.ts': [
        "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
        row.imported,
        `export default (async (${'parameters' in row ? row.parameters : '_context, next'}) => {`,
        ...('empty' in row
          ? ['return next();']
          : [
              ...('extra' in row ? [row.extra] : []),
              "if (!true) return new Response('denied', { status: 403 });",
              'const response = await next();',
              "response.headers.set('X-Checked', 'yes');",
              'return response;',
            ]),
        'parameters' in row ? '});' : '}) satisfies RouteMiddleware;',
      ].join('\n'),
    });
    apps.push(app);
    const reasons = compile(app).refusals.map((item) => item.reason);

    const missing = expect.stringContaining('no extracted part retains its evaluation');

    expect(reasons).toStrictEqual(row.refused ? [missing] : []);
  });
});
