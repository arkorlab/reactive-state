import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const FILE = 'app/boards/[projectId]/middleware.ts';
const GENERATED = 'middleware/app/boards/[projectId].envelope.ts';
const CASES = [
  {
    name: 'an unread response named locals',
    response: 'locals',
    audit: 'audit',
    statements: 'const {} = await audit();',
    header: null,
  },
  {
    name: 'an after-local declaration named _locals',
    response: 'response',
    audit: 'audit',
    statements: 'const _locals = await audit();',
    header: null,
  },
  {
    name: 'an import called _locals',
    response: 'response',
    audit: '_locals',
    statements: 'const {} = await _locals();',
    header: null,
  },
  {
    name: 'an ordinary unread response',
    response: 'response',
    audit: 'audit',
    statements: 'const {} = await audit();',
    header: null,
  },
  {
    name: 'an unread response named _locals',
    response: '_locals',
    audit: 'audit',
    statements: 'const {} = await audit();',
    header: null,
  },
  {
    name: 'a read response named locals',
    response: 'locals',
    audit: 'audit',
    statements: "const {} = await audit(); locals.headers.set('X-Audit', 'ready');",
    header: 'ready',
  },
] as const;

describe('distinct parameters in generated middleware after functions', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async ({ audit, header, response, statements }) => {
    const app = await application({
      'audit.ts': 'export let calls = 0; export async function audit() { calls += 1; return {}; }',
      [FILE]: [
        "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
        `import { audit as ${audit} } from '@/audit';`,
        'export default (async (_context, next) => {',
        `  const ${response} = await next();`,
        `  ${statements}`,
        `  return ${response};`,
        '}) satisfies RouteMiddleware;',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);
    const paths = path.join(import.meta.dirname, '../src/authority/paths.ts');
    const ran = node(
      [
        `import { registerPaths } from ${JSON.stringify(paths)};`,
        `registerPaths(${JSON.stringify(app.tsconfig)});`,
        `const envelope = await import(${JSON.stringify(path.join(app.out, GENERATED))});`,
        "const response = new Response('ready');",
        'await envelope.after({}, response);',
        "const audit = await import('@/audit');",
        "process.stdout.write(JSON.stringify({ calls: audit.calls, body: await response.text(), header: response.headers.get('X-Audit') }));",
      ].join('\n'),
      app.root,
    );

    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    expect(JSON.parse(ran.stdout)).toStrictEqual({ body: 'ready', calls: 1, header });
  });
});
