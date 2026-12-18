import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const WRITER = "{ viewer: '', remember(id: string) { this.viewer = id; } }";
const QUIET = "{ viewer: '', remember(_id: string) {} }";
const CASES = [
  {
    name: 'a factory writer before a quiet return',
    source: `function make(flag: boolean) { if (flag) return ${WRITER}; return ${QUIET}; } export const holder = make(true);`,
    shared: false,
  },
  {
    name: 'a factory writer after a quiet return',
    source: `function make(flag: boolean) { if (flag) return ${QUIET}; return ${WRITER}; } export const holder = make(false);`,
    shared: false,
  },
  {
    name: 'an uncertain factory return beside a quiet return',
    source: `function changes() { return ${WRITER}; } function make(flag: boolean) { if (flag) return { viewer: '', remember() {}, ...changes() }; return ${QUIET}; } export const holder = make(true);`,
    shared: false,
  },
  {
    name: 'an inline conditional field arrow',
    source:
      "class Holder { viewer = ''; constructor(readonly enabled: boolean) {} remember = this.enabled ? (id: string) => { this.viewer = id; } : (_id: string) => {}; } export const holder = new Holder(true);",
    shared: false,
  },
  {
    name: 'an inline logical field arrow',
    source:
      "class Holder { viewer = ''; constructor(readonly enabled: boolean) {} remember = (this.enabled && ((id: string) => { this.viewer = id; })) || ((_id: string) => {}); } export const holder = new Holder(true);",
    shared: false,
  },
  {
    name: 'an ordinary conditional field function',
    source:
      "class Holder { viewer = ''; constructor(readonly enabled: boolean) {} remember = this.enabled ? function(this: Holder, id: string) { this.viewer = id; } : function(_id: string) {}; } export const holder = new Holder(true);",
    shared: false,
  },
];

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('factory returns and class field receiver method candidates', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('traces $name', async ({ source, shared }) => {
    const app = await application({
      'viewer-store.ts': source,
      'app/api/remember/route.ts': [
        "import { holder } from '@/viewer-store';",
        "export function GET() { holder.remember('private'); return new Response(); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { holder } from '@/viewer-store';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={holder.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared });
    expect(board?.private !== undefined).toBe(!shared);
  });
});
