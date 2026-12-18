import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readMiddleware } from '../src/compiler/middleware.ts';
import { Modules } from '../src/compiler/modules.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';

/**
 * A route middleware asserts a type by `as` alone, in what the host runs of it too. Node strips no
 * assertion in angle brackets of the guard, and the check of what both parts bind sees no object
 * through one. Each part is handed `params` of its own: a guard that read the param as the route
 * gives it would let `ADMIN` through, in the first row, where the source answers 403.
 */

interface Row {
  readonly what: string;
  /** What the middleware does before `next`. */
  readonly before: readonly string[];
  /** What its header after `next` is of: the param, where none is given. */
  readonly header?: string;
  /** What stands ahead of the middleware, and after it: `satisfies RouteMiddleware`, where none is. */
  readonly around?: readonly [string, string];
}

const FORBIDS = "if (params.id === 'admin') return new Response(null, { status: 403 });";

const REFUSED: readonly Row[] = [
  {
    before: [
      'const id = ((<any>params.id) = params.id.toLowerCase());',
      'await requireUser();',
      FORBIDS,
      'void id;',
    ],
    what: 'a param the host writes, which the guard reads',
  },
  {
    before: ['await requireUser();', "(<any>params).id = 'x';"],
    what: 'a member of `params` asserted, which the guard writes',
  },
  {
    before: ['await requireUser();', 'const read = () => <string>params.id;', 'void read;'],
    what: 'a param only read, in a function the guard holds',
  },
  {
    before: ['await requireUser();', FORBIDS],
    header: '<string>params.id',
    what: 'a param the header is of, after `next`',
  },
  {
    before: ['await requireUser();', FORBIDS],
    around: ['<RouteMiddleware>', ''],
    what: 'the middleware itself',
  },
];

const TAKEN: readonly Row[] = [
  {
    before: ['await requireUser();', FORBIDS],
    header: 'params.id as string',
    what: 'an assertion by `as`',
  },
  {
    before: ['const same = <T>(value: T): T => value;', 'await requireUser();', FORBIDS],
    header: 'same(params.id)',
    what: 'a type parameter',
  },
];

describe('an assertion in angle brackets in a route middleware', () => {
  let api: API;
  let src: string;

  beforeAll(async () => {
    api = openTypeScript();
    const prefix = path.join(os.tmpdir(), 'reactive-state-angle-brackets-');
    src = path.join(await realpath(await mkdtemp(prefix)), 'src');
    await mkdir(path.join(src, 'app'), { recursive: true });
    await writeFile(path.join(path.dirname(src), 'tsconfig.json'), '{}');
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await rm(path.dirname(src), { force: true, recursive: true });
  });

  /** Why the middleware of `row` is refused: none where it is taken. */
  async function refusalOf(row: Row): Promise<unknown> {
    const { around = ['', ' satisfies RouteMiddleware'], before, header = 'params.id' } = row;
    const [ahead, after] = around;
    const middleware = [
      'async ({ params }, next) => {',
      ...before.map((line) => `  ${line}`),
      '  const response = await next();',
      `  response.headers.set('X-Read', ${header});`,
      '  return response;',
      '}',
    ].join('\n');
    const file = path.join(src, 'app', 'middleware.ts');
    await writeFile(
      file,
      [
        "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
        "import { requireUser } from '@arkorlab/reactive-state/server';",
        `export default ${ahead}(${middleware})${after};`,
        '',
      ].join('\n'),
    );
    using modules = new Modules(api, src);
    try {
      readMiddleware({ file, id: '', modules });
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : error;
    }
  }

  it.each(REFUSED)('is refused of $what', async (row) => {
    await expect(refusalOf(row)).resolves.toContain('asserts a type by `as`, never in angle');
  });

  it.each(TAKEN)('is not $what, which is taken', async (row) => {
    await expect(refusalOf(row)).resolves.toBeUndefined();
  });
});
