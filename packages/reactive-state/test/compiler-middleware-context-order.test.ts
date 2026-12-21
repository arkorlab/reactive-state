import path from 'node:path';

import { ScriptTarget } from 'typescript/ast';
import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const OUTER = 'app/boards/middleware.ts';
const INNER = 'app/boards/[projectId]/middleware.ts';
const GUARDED = [
  "import { requireUser, type RouteMiddleware } from '@arkorlab/reactive-state/server';",
  'export default (async (_context, next) => { await requireUser(); return next(); }) satisfies RouteMiddleware;',
].join('\n');
const ENVELOPE = [
  "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
  'export default (async (_context, next) => {',
  '  const response = await next();',
  "  response.headers.set('X-Outer', 'yes');",
  '  return response;',
  '}) satisfies RouteMiddleware;',
].join('\n');

interface Case {
  readonly name: string;
  readonly parameter: string;
  readonly value: string;
  readonly refused: boolean;
  readonly outer?: 'none' | 'envelope';
  readonly before?: string;
  readonly params?: string;
}

const CASES: readonly Case[] = [
  {
    name: 'after-only nested default under an outer guard',
    parameter: "{ params: { missing = decodeURIComponent('%') } }",
    value: 'String(missing)',
    refused: true,
  },
  {
    name: 'after-only computed key under an outer guard',
    parameter: "{ params: { [decodeURIComponent('%')]: missing } }",
    value: 'String(missing)',
    refused: true,
  },
  {
    name: 'after-only array destructuring under an outer guard',
    parameter: "{ params: { projectId: [, , last = decodeURIComponent('%')] } }",
    value: 'last',
    params: '{ projectId: string }',
    refused: true,
  },
  {
    name: 'after-only nested object destructuring under an outer guard',
    parameter: "{ params: { missing: { length } = JSON.parse('null') } }",
    value: 'String(length)',
    refused: true,
  },
  {
    name: 'the same default without an outer middleware',
    parameter: "{ params: { missing = decodeURIComponent('%') } }",
    value: 'String(missing)',
    outer: 'none',
    refused: false,
  },
  {
    name: 'the same default under a plain envelope',
    parameter: "{ params: { missing = decodeURIComponent('%') } }",
    value: 'String(missing)',
    outer: 'envelope',
    refused: false,
  },
  {
    name: 'whole context handed to after under an outer guard',
    parameter: 'context',
    value: "String(context.params['projectId'])",
    refused: false,
  },
  {
    name: 'an envelope with no retained context under an outer guard',
    parameter: '_context',
    value: "'fixed'",
    refused: false,
  },
  {
    // The finite binding proof keeps this native quiet property read ahead of the guard.
    name: 'retained plain destructuring follows the finite quiet proof',
    parameter: '{ params }',
    value: "String(params['projectId'])",
    refused: false,
  },
  {
    name: 'an unused plain context binding is omitted',
    parameter: '{ params }',
    value: "'fixed'",
    refused: false,
  },
  {
    name: 'an existing explicit before statement under an outer guard',
    parameter: '_context',
    value: 'requestId',
    before: 'const requestId = crypto.randomUUID();',
    refused: true,
  },
];

/** Binding work runs at invocation, even when the original middleware's body only adds a header. */
describe('the context binding of a middleware below a guard', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const contract =
      row.params === undefined ? 'RouteMiddleware' : `RouteMiddleware<${row.params}>`;
    const inner = [
      "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
      `export default (async (${row.parameter}, next) => {`,
      ...(row.before === undefined ? [] : [row.before]),
      '  const response = await next();',
      `  response.headers.set('X-Inner', ${row.value});`,
      '  return response;',
      `}) satisfies ${contract};`,
    ].join('\n');
    const app = await application({
      [INNER]: inner,
      ...(row.outer !== 'none' && {
        [OUTER]: row.outer === 'envelope' ? ENVELOPE : GUARDED,
      }),
    });
    apps.push(app);
    const file = path.join(app.src, INNER);
    using checker = openTypeScript(app.root);
    using program = checker.createProgram([file], {
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      noPropertyAccessFromIndexSignature: true,
      noUncheckedIndexedAccess: true,
      skipLibCheck: true,
      strict: true,
      target: ScriptTarget.ES2023,
      types: [],
    });
    const diagnostics = [
      ...program.getSyntacticDiagnostics(file),
      ...program.getSemanticDiagnostics(file),
    ].map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

    const compiled = compile(app);
    const reasons = compiled.refusals.map((each) => each.reason);

    const ordering = expect.stringContaining('would run ahead of the guard');

    expect(reasons).toStrictEqual(row.refused ? [ordering] : []);
  });
});
