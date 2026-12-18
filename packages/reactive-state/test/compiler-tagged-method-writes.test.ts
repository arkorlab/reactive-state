/* eslint-disable no-template-curly-in-string -- These strings are compiled application source. */
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import {
  application,
  type Application,
  compiledApp,
  output,
  removed,
} from './fixtures/application.ts';

interface Case {
  readonly name: string;
  readonly source: string;
  readonly called: string;
  readonly shared: boolean;
  readonly read?: string;
}

const WRITING =
  "export const box = { viewer: '', remember(_parts: TemplateStringsArray, id: string) { this.viewer = id; } };";
const GENERATOR =
  "export const box = { viewer: '', *remember(_parts: TemplateStringsArray, id: string) { this.viewer = id; yield id; } };";
const CASES: readonly Case[] = [
  {
    name: 'a direct source method tag',
    source: WRITING,
    called: 'box.remember`${id}`',
    shared: false,
  },
  {
    name: 'a bracket source method tag',
    source: WRITING,
    called: 'box["remember"]`${id}`',
    shared: false,
  },
  {
    name: 'an aliased receiver tag',
    source: WRITING,
    called: 'const current = box; current.remember`${id}`',
    shared: false,
  },
  {
    name: 'a nested receiver tag',
    source: WRITING,
    called: 'const holders = { box }; holders.box.remember`${id}`',
    shared: false,
  },
  {
    name: 'a source helper invoked as a tag',
    source:
      "export const box = { viewer: '', remember(id: string) { this.write`${id}`; }, write(_parts: TemplateStringsArray, id: string) { this.viewer = id; } };",
    called: 'box.remember(id)',
    shared: false,
  },
  {
    name: 'a consumed generator tag',
    source: GENERATOR,
    called: '[...box.remember`${id}`]',
    shared: false,
  },
  {
    name: 'a native tag through a this member alias',
    source: [
      "import { list } from '@/viewer-list';",
      "export const box = { viewer: '', list, remember(_parts: TemplateStringsArray, id: string) { const current = this.list; current.push`${id}`; } };",
    ].join('\n'),
    called: 'box.remember`${id}`',
    shared: false,
  },
  {
    name: 'a native Map tag',
    source: 'export const box = new Map<unknown, string>();',
    called: 'box.set`${id}`',
    read: "box.get('viewer')",
    shared: false,
  },
  {
    name: 'a native array tag',
    source: 'export const box: unknown[] = [];',
    called: 'box.push`${id}`',
    read: 'box.length',
    shared: false,
  },
];

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('retained receiver writes through member template tags', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(applications.map((app) => removed(app)));
  });

  it.each(CASES)('$name', async ({ called, read = 'box.viewer', shared, source }) => {
    const app = await application({
      'viewer-box.ts': source,
      'viewer-list.ts': 'export const list: unknown[] = [];',
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        `export function rememberViewer() { const id = 'private'; ${called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        'return <section data-viewer={READ}>{children}</section>;'.replace('READ', () => read),
        '}',
      ].join('\n'),
    });
    applications.push(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared });
    expect(board?.private !== undefined).toBe(!shared);
  });
});
