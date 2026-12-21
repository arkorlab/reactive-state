import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * What a route's reason says of what a module keeps between calls, as the closed rules find it
 * (`kept-reason.ts`): a member the module's top level gives a function, which code may change, in
 * the words of the package README's table of ordinary forms; and of code in a module the route's
 * part reaches, or a server operation it may call reaches, the module the quoted code is of.
 */

/** The board's route, whose layout these rows give. */
const ROUTE = '/boards/[projectId]';

/** The board's layout, as a reason names it. */
const LAYOUT = '`app/boards/[projectId]/layout.tsx`';

/** A layout of the board that renders what `zz/holder.ts`'s `shown` answers. */
const READING = [
  "import type { ReactNode } from 'react';",
  "import { shown } from '@/zz/holder';",
  '',
  'export default async function Layout({ children }: { children?: ReactNode }) {',
  '  return <section data-shown={await shown()}>{children}</section>;',
  '}',
  '',
].join('\n');

/** A layout of the board that holds `statements` at its top level and renders `shown`'s answer. */
function holding(statements: readonly string[]): string {
  return [
    "import type { ReactNode } from 'react';",
    '',
    ...statements,
    '',
    'export default async function Layout({ children }: { children?: ReactNode }) {',
    '  return <section data-shown={shown()}>{children}</section>;',
    '}',
    '',
  ].join('\n');
}

/** A layout of the board that renders what the server operation `track` answers. */
const TRACKING = [
  "import type { ReactNode } from 'react';",
  "import { track } from '@/actions/zz-track';",
  '',
  'export default async function Layout({ children }: { children?: ReactNode }) {',
  '  return <section data-hits={await track()}>{children}</section>;',
  '}',
  '',
].join('\n');

/** What the layout that calls `track` is told: the call, and what to change of it. */
const CALLS = `${LAYOUT} may call the server operation \`track\` of \`actions/zz-track.ts\` as it renders, which`;

/** What to change of a call of `track`. */
const CALL_CHANGE =
  'hand the operation to a form, and move what a render reads into a module of its own';

/** A member the top level gives a function, which code may change. */
const GIVEN = [
  "function viewerName(): string { return 'v'; }",
  'viewerName.cache = new Map<string, string>();',
  'function shown(): string { return String(viewerName.cache.size); }',
];

/** A `let` a function of the module counts in. */
const COUNTED = [
  'let count = 0;',
  'function shown(): string { count += 1; return String(count); }',
];

/** A function of `zz/holder.ts`'s that may hold what it is handed, and what the layout reads there. */
const REGISTERING = 'function register(_name: string, _part: unknown): void {}';
const SHOWING = "export async function shown(): Promise<string> { return 'x'; }";

/** Why the layout is private that reaches `name` of `zz/holder.ts`, which `code` hands on. */
function handedOn(name: string, code: string): string {
  return `${LAYOUT} reaches \`${name}\` of \`zz/holder.ts\`, which it hands on (\`${code}\`), so that other code may write it between calls: declare it \`as const\`, or make it in the function that reads it`;
}

describe('what a route’s reason says a module keeps', () => {
  const { apps, compile } = compilerApplications();

  /** The board's registration, of the application `files` writes over the fixture's. */
  async function boardOf(files: Readonly<Record<string, string>>): Promise<unknown> {
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const route = compiled.manifest?.routes.find(
      (each): each is RouteRegistration => each.route === ROUTE && 'root' in each,
    );
    return { private: route?.private, shared: route?.shared };
  }

  it.each([
    {
      expected: `${LAYOUT} keeps a member of \`viewerName\` that code may change (\`viewerName.cache = new Map<string, string>()\`): make it in the function that reads it`,
      files: { 'app/boards/[projectId]/layout.tsx': holding(GIVEN) },
      what: 'a member its top level gives a function',
    },
    {
      expected: `${LAYOUT} reaches \`viewerName\` of \`zz/holder.ts\`, a member of which code may change (\`viewerName.cache = new Map<string, string>()\`): make it in the function that reads it`,
      files: {
        'app/boards/[projectId]/layout.tsx': READING,
        'zz/holder.ts': GIVEN.map((line) =>
          line.replace(/^function shown/u, 'export async function shown'),
        ).join('\n'),
      },
      what: 'a member another module’s top level gives a function',
    },
    {
      expected: `${LAYOUT} keeps \`count\`, a \`let\` (\`let count = 0\`), which code may change between calls: make it in the function that reads it`,
      files: { 'app/boards/[projectId]/layout.tsx': holding(COUNTED) },
      what: 'its own `let`',
    },
    {
      expected: `${LAYOUT} reaches \`count\` of \`zz/holder.ts\`, a \`let\` (\`let count = 0\`), which code may change between calls: make it in the function that reads it`,
      files: {
        'app/boards/[projectId]/layout.tsx': READING,
        'zz/holder.ts': COUNTED.map((line) =>
          line.replace(/^function shown/u, 'export async function shown'),
        ).join('\n'),
      },
      what: 'a `let` of a module it imports, named',
    },
    {
      expected: `${LAYOUT} reaches \`fragments\` of \`zz/holder.ts\`, which a function of its writes between calls (\`fragments.COUNTED.mapWith(Number)\`): keep what changes in the database or in a state`,
      files: {
        'app/boards/[projectId]/layout.tsx': READING,
        'zz/fragments.ts': [
          "import { sql } from 'drizzle-orm';",
          'export const COUNTED = sql`count(*)`;',
        ].join('\n'),
        'zz/holder.ts': [
          "import * as fragments from '@/zz/fragments';",
          'export async function shown(): Promise<string> { fragments.COUNTED.mapWith(Number); return "x"; }',
        ].join('\n'),
      },
      what: 'a builder’s value of a module imported whole, changed',
    },
    {
      expected: handedOn('Card', "register('card', memo(Card))"),
      files: {
        'app/boards/[projectId]/layout.tsx': READING,
        'zz/holder.ts': [
          "import { memo } from 'react';",
          REGISTERING,
          'function Card(): null { return null; }',
          "register('card', memo(Card));",
          SHOWING,
        ].join('\n'),
      },
      what: 'a component within a call of React’s `memo`, handed to a function as the module loads, named',
    },
    {
      expected: handedOn('register', "register('chart', dynamic(() => import('./fragments')))"),
      files: {
        'app/boards/[projectId]/layout.tsx': READING,
        'zz/fragments.ts': 'export default function Chart(): null { return null; }',
        'zz/holder.ts': [
          "import dynamic from 'next/dynamic';",
          REGISTERING,
          "register('chart', dynamic(() => import('./fragments')));",
          SHOWING,
        ].join('\n'),
      },
      what: 'what a loader answers, handed so: the function it is handed to, as it has no name',
    },
    {
      expected: handedOn('register', "register('theme', createContext(null))"),
      files: {
        'app/boards/[projectId]/layout.tsx': READING,
        'zz/holder.ts': [
          "import { createContext } from 'react';",
          REGISTERING,
          "register('theme', createContext(null));",
          SHOWING,
        ].join('\n'),
      },
      what: 'what a maker of nothing answers, handed so: the same',
    },
    {
      expected: `${CALLS} keeps \`hits\`, a \`let\` (\`let hits = 0\`), which code may change between calls: ${CALL_CHANGE}`,
      files: {
        'actions/zz-track.ts': [
          "'use server';",
          'let hits = 0;',
          'export async function track(): Promise<number> { hits += 1; return hits; }',
        ].join('\n'),
        'app/boards/[projectId]/layout.tsx': TRACKING,
      },
      what: 'a `let` of a server operation’s module',
    },
    {
      expected: `${CALLS} reaches \`hits\` of \`zz/counter.ts\`, a \`let\` (\`let hits = 0\`), which code may change between calls: ${CALL_CHANGE}`,
      files: {
        'actions/zz-track.ts': [
          "'use server';",
          "import { hit } from '@/zz/counter';",
          'export async function track(): Promise<number> { return hit(); }',
        ].join('\n'),
        'app/boards/[projectId]/layout.tsx': TRACKING,
        'zz/counter.ts': [
          'let hits = 0;',
          'export function hit(): number { hits += 1; return hits; }',
        ].join('\n'),
      },
      what: 'a `let` of a module a server operation reaches, named',
    },
  ])('says of $what what it keeps, and where', async ({ expected, files }) => {
    await expect(boardOf(files)).resolves.toStrictEqual({ private: expected, shared: false });
  });
});
