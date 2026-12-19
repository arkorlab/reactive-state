import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'borrowed-dataview',
    call: 'const view=new DataView(box.bytes.buffer);DataView.prototype.setUint8.call(view,0,77)',
    shared: false,
    changed: true,
  },
  {
    name: 'borrowed-typed-call',
    call: 'const view=new Uint8Array(box.bytes.buffer);Uint8Array.prototype.fill.call(view,77)',
    shared: false,
    changed: true,
  },
  {
    name: 'borrowed-typed-apply',
    call: 'const view=new Uint8Array(box.bytes.buffer);Uint8Array.prototype.fill.apply(view,[77])',
    shared: false,
    changed: true,
  },
  {
    name: 'borrowed-reflect',
    call: 'const view=new DataView(box.bytes.buffer);Reflect.apply(DataView.prototype.setUint8,view,[0,77])',
    shared: false,
    changed: true,
  },
  {
    name: 'borrowed-alias',
    call: 'const view=new DataView(box.bytes.buffer);const set=DataView.prototype.setUint8;set.call(view,0,77)',
    shared: false,
    changed: true,
  },
  {
    // Known precision gap: main's reading of a view's backing buffer (`heldByBackingView`) answers
    // the buffer's owner for any write whose target is the view, an own property or a method of the
    // application's among them; the run changes no byte.
    name: 'borrowed-fake',
    call: 'const view=new Uint8Array(box.bytes.buffer);const custom={fill(){}};custom.fill.call(view,77)',
    shared: false,
    changed: false,
  },

  {
    name: 'direct-uint8-buffer',
    call: 'new Uint8Array(box.bytes.buffer).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'data-view',
    call: 'new DataView(box.bytes.buffer).setUint8(0, 77)',
    shared: false,
    changed: true,
  },
  {
    name: 'direct-slot',
    call: 'new Uint8Array(box.bytes.buffer)[0] = 77',
    shared: false,
    changed: true,
  },
  {
    name: 'alias-buffer',
    call: 'const buffer = box.bytes.buffer; new Uint8Array(buffer).fill(77)',
    shared: false,
    changed: true,
  },
  {
    // Known precision gap: main's reading of a view's backing buffer (`heldByBackingView`) answers
    // the buffer's owner for any write whose target is the view, an own property or a method of the
    // application's among them; the run changes no byte.
    name: 'fresh-view-own-property',
    call: 'const view=new Uint8Array(box.bytes.buffer);Object.defineProperty(view,"note",{value:77})',
    shared: false,
    changed: false,
  },
  {
    // Known precision gap: main's reading of a view's backing buffer (`heldByBackingView`) answers
    // the buffer's owner for any write whose target is the view, an own property or a method of the
    // application's among them; the run changes no byte.
    name: 'data-view-own-property',
    call: 'const view=new DataView(box.bytes.buffer);Object.defineProperty(view,"note",{value:77})',
    shared: false,
    changed: false,
  },
  {
    name: 'view-alias',
    call: 'const view=new Uint8Array(box.bytes.buffer);const alias=view;alias.fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'view-index-alias',
    call: 'const view=new Uint8Array(box.bytes.buffer);const alias=view;alias[0]=77',
    shared: false,
    changed: true,
  },
  {
    // Known precision gap: main's reading of a view's backing buffer (`heldByBackingView`) answers
    // the buffer's owner for any write whose target is the view, an own property or a method of the
    // application's among them; the run changes no byte.
    name: 'dataview-numeric-own',
    call: 'const view=new DataView(box.bytes.buffer);(view as DataView & {[key:number]:number})[0]=77',
    shared: false,
    changed: false,
  },
  {
    name: 'index-increment',
    call: 'const view=new Uint8Array(box.bytes.buffer);view[0]++',
    shared: false,
    changed: true,
    value: 1,
  },
] as const;

describe('native buffer view writes retain imported storage', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': 'export function box() {} box.bytes = new Uint8Array(8);',
      ...('importedArguments' in item && {
        'viewer-arguments.ts':
          "import { box } from '@/viewer-box'; export const args: [string, Uint8Array] = ['private', box.bytes];",
      }),
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        ...('importedArguments' in item ? ["import { args } from '@/viewer-arguments';"] : []),
        'startup' in item
          ? `${item.call}; export function rememberViewer() {}`
          : `export function rememberViewer() { ${item.call}; }`,
      ].join('\n'),
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-byte={box.bytes[0]}>{children}</section>; }",
    });
    apps.push(app);
    const native = node(
      `import {stripTypeScriptTypes} from "node:module"; const box={bytes:new Uint8Array(8)}; { eval(stripTypeScriptTypes(${JSON.stringify(item.call)}, {mode:"strip"})); } console.log(box.bytes[0]);`,
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const changedValue = 'value' in item ? item.value : 77;

    expect(Number(native.stdout.trim())).toBe(item.changed ? changedValue : 0);

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: item.shared });
    expect(board?.private !== undefined).toBe(!item.shared);
  });
});
