import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** An identity-mapped spread keeps its selected Error whatever harmless native work surrounds it. */
interface Case {
  readonly id: string;
  readonly body: string;
  readonly refused: boolean;
}

const CASES: readonly Case[] = [
  {
    id: 'constructed-error-in-spread',
    body: 'return Array.from([...[new Error("fixed")]], (item) => item)[0]!.stack;',
    refused: true,
  },
  {
    id: 'called-error-in-spread',
    body: 'return Array.from([...[Error("fixed")]], (item) => item)[0]!.stack;',
    refused: true,
  },
  {
    id: 'called-error-beside-record-spread',
    body: 'return Array.from([...[{ stack: "fixed" }], Error("other")], (item) => item)[0]!.stack;',
    refused: false,
  },
  {
    id: 'plain-object-copy-after-error',
    body: 'const plain = { label: "x" }; return Array.from([...[error], { ...plain }], (item) => item)[0]!.stack;',
    refused: true,
  },
  {
    id: 'plain-object-copy-after-record',
    body: 'const plain = { label: "x" }; return Array.from([...[{ stack: "fixed" }], { ...plain }], (item) => item)[0]!.stack;',
    refused: false,
  },
  {
    id: 'object-literal-copy-after-error',
    body: 'return Array.from([...[error], { ...{ label: "x" } }], (item) => item)[0]!.stack;',
    refused: true,
  },
];

describe('identity-mapped Array.from spreads beside native work', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$id', async ({ body, refused }) => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        `function frames(error: Error) { ${body} }`,
        "export function normalizeFilter(value: string): TodoFilter { return String(frames(new Error('ours'))).length > 40 ? 'all' : value === 'active' || value === 'done' ? value : 'all'; }",
      ].join('\n'),
    });
    apps.push(app);
    const reasons = compile(app).refusals.map((item) => item.reason);
    const shared = expect.stringContaining('a shared module that answers otherwise');

    expect(reasons).toStrictEqual(refused ? [shared] : []);
  });
});
