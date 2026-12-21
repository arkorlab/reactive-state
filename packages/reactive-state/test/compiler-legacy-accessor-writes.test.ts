import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CALLABLE = "export function box() { return 'fixed'; } box.viewer = '';";
const QUIET_GETTER =
  "export const box = { viewer: '', __defineGetter__(_key: string, _getter: () => string) {} };";
const CASES = [
  {
    name: 'native borrowing bypasses own method',
    source: QUIET_GETTER,
    called: "Object.prototype.__defineGetter__.call(box, 'viewer', () => userId)",
    shared: false,
  },
  {
    name: 'getter lookup is read only',
    called: "void box.__lookupGetter__('viewer')",
    shared: true,
  },
  {
    name: 'setter lookup is read only',
    called: "void box.__lookupSetter__('viewer')",
    shared: true,
  },
  {
    name: 'own getter method stays quiet',
    source: QUIET_GETTER,
    called: "box.__defineGetter__('viewer', () => userId)",
    shared: true,
    childShared: false,
  },
  {
    name: 'own setter method stays quiet',
    source:
      "export const box = { viewer: '', __defineSetter__(_key: string, _setter: (value: string) => void) {} };",
    called: "box.__defineSetter__('viewer', (_value: string) => { void userId; })",
    shared: true,
    childShared: false,
  },
  {
    name: 'own writing getter method stays private',
    source:
      "export const box = { viewer: '', __defineGetter__(_key: string, getter: () => string) { this.viewer = getter(); } };",
    called: "box.__defineGetter__('viewer', () => userId)",
    shared: false,
  },
  {
    name: 'shadowed Reflect method stays quiet',
    prelude:
      'const Reflect = { apply(_method: unknown, _receiver: unknown, _values: unknown[]) {} };',
    called: "Reflect.apply(Object.prototype.__defineGetter__, box, ['viewer', () => userId])",
    shared: true,
  },
  {
    name: 'uninvoked native bind stays quiet',
    called: 'const define = Object.prototype.__defineGetter__.bind(box); void define;',
    shared: true,
  },
  {
    name: 'ordinary factory results stay opaque',
    prelude: 'function fresh() { return function local() {}; }',
    called: "const local = fresh(); local.__defineGetter__('viewer', () => userId)",
    shared: true,
  },
  {
    name: 'local receiver shadows imported callable',
    called:
      "function install(box: { __defineGetter__(key: string, getter: () => string): void }) { box.__defineGetter__('viewer', () => userId); } install({ __defineGetter__() {} })",
    shared: true,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('legacy accessor definitions change retained receivers', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': 'source' in item ? item.source : CALLABLE,
      'viewer-store.ts': [
        "import { requireUser } from '@arkorlab/reactive-state/server';",
        "import { box } from '@/viewer-box';",
        'prelude' in item ? item.prelude : '',
        `export async function rememberViewer() { const userId = (await requireUser()).id; ${item.called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export async function GET() { await rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
      'components/accessor-reader.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function AccessorReader() { return <p>{box.viewer}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(compiled.manifest?.components['components/accessor-reader']?.shareable === true).toBe(
      'childShared' in item ? item.childShared : item.shared,
    );

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const route = manifest.routes.find((each) => each.route === '/boards/[projectId]');

    expect(route).toMatchObject({ shared: item.shared });
    expect(route?.private !== undefined).toBe(!item.shared);
  });
});
