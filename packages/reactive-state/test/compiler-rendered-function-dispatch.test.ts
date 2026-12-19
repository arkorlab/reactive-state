import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('calling an initializer input with an explicit receiver', () => {
  const { apps, compile } = compilerApplications();
  const now = '() => Date.now()';
  const run = '(task = () => 4) => task()';
  const defaultClock = '(task = () => Date.now()) => task()';

  it.each([
    { body: 'read.call(undefined)', read: now, shared: false },
    { body: 'read.apply(undefined, [])', read: now, shared: false },
    { body: 'read.call(undefined)', read: 'fromModule', implementation: now, shared: false },
    { body: 'read.call(undefined, next)', read: run, shared: false },
    { body: 'read.apply(undefined, [next])', read: run, shared: false },
    { body: 'read.apply(undefined, [,])', read: defaultClock, shared: false },
    { body: 'read.call(undefined, ...[,])', read: defaultClock, shared: false },
    { body: 'read.call({read: next})', read: 'function () { return this.read(); }', shared: false },
    {
      body: 'read[method]({read: next})',
      read: 'function () { return this.read(); }',
      shared: false,
    },
  ])('checks $body with $read $implementation', async ({ body, read, implementation, shared }) => {
    const app = await application({
      ...(implementation !== undefined && {
        'lib/reader.ts': `export const fromModule = ${implementation};`,
      }),
      'hooks/use-draft.ts': [
        "import {useState} from 'react';",
        'type Read = (next?: () => number) => number;',
        'export function useDraft(read: Read, next: () => number) {',
        body.includes('[method]') ? "  const method = 'call' as const;" : '',
        `  return useState(() => ${body});`,
        '}',
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {useDraft} from '@/hooks/use-draft';",
        implementation === undefined ? '' : "import {fromModule} from '@/lib/reader';",
        'export default function PublicBoard({ projectId }: { projectId: string }) {',
        `  const [draft] = useDraft(${read}, () => Date.now());`,
        "  return <p>{typeof draft === 'number' ? draft : 'Ready'} {projectId}</p>;",
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);
    const route = result.manifest?.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(result.refusals).toStrictEqual([]);
    expect(route).toMatchObject({ shared });
  });
});
