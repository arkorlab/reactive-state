import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * Iterating an object runs its iterator method, which is application code. Copying an object
 * literal with spread syntax reads no getter, so only the copy is quiet work before a mapped read.
 */
interface Case {
  readonly id: string;
  readonly module?: string;
  readonly body: string;
  readonly refused: boolean;
}

const RECORDS = 'const records = { *[Symbol.iterator]() { yield { stack: "fixed" }; } };';

const CASES: readonly Case[] = [
  {
    id: 'iterable-records-in-spread',
    module: RECORDS,
    body: 'return Array.from([...records], (item) => item)[0]!.stack;',
    refused: false,
  },
  {
    id: 'iterable-copy-by-object-spread-stays-quiet',
    module: RECORDS,
    body: 'return Array.from([...[error], { ...records }], (item) => item)[0]!.stack;',
    refused: true,
  },
  {
    id: 'known-list-spread-stays-quiet',
    body: 'return Array.from([...[error], ...[1]], (item) => item)[0]!.stack;',
    refused: true,
  },
];

describe('identity-mapped Array.from spreads of iterable objects', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$id', async ({ module = '', body, refused }) => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        module,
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
