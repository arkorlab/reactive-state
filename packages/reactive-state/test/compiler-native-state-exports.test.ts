import path from 'node:path';

import { isCallExpression, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { reactRenderHook, reactStateOrigin } from '../src/compiler/browser-only.ts';
import { openTypeScript } from '../src/compiler/index.ts';
import { Modules } from '../src/compiler/modules.ts';
import { rememberStateImports } from '../src/compiler/react-state-exports.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('native React state re-exported by application modules', () => {
  const { apps, compile } = compilerApplications();

  it('distinguishes render hooks, shadowed names and competing star exports', async () => {
    const app = await application({
      'ui/memo.ts': "export {useMemo as select, useMemo as shared} from 'react';",
      'ui/reducer.ts': "export {useReducer as select, useMemo as shared} from 'react';",
      'ui/state.ts': "export {useState as select} from 'react';",
      'ui/barrel.ts': "export * from './memo';export * from './reducer';",
      'ui/conflict.ts': "export * from './memo';export * from './state';",
      'ui/view.ts': "export * as View from 'react';",
      'ui/calls.ts': [
        "import {useMemo as calc} from 'react';import * as React from 'react';",
        "import {select,shared} from './barrel';import {select as mixed} from './conflict';",
        "import {View} from './view';import * as memo from './memo';import * as ui from './view';",
        "const key = 'useSyncExternalStore';",
        "calc();React['useReducer']();View[key]();memo.select();shared();select();mixed();",
        'function local(calc: () => void) { calc(); }',
        'View.useCallback();React.useState();ui.View.useMemo();',
      ].join('\n'),
    });
    apps.push(app);
    using api = openTypeScript();
    using modules = new Modules(api, app.src);
    rememberStateImports(modules);
    const parsed = modules.parse(path.join(app.src, 'ui/calls.ts'), false);
    const found: (readonly [string | undefined, string])[] = [];
    const visit = (node: Node): void => {
      if (isCallExpression(node))
        found.push([reactRenderHook(node.expression), reactStateOrigin(node.expression)]);
      node.forEachChild(visit);
    };
    visit(parsed.sourceFile);

    expect(found).toStrictEqual([
      ['useMemo', 'other'],
      ['useReducer', 'other'],
      ['useSyncExternalStore', 'other'],
      ['useMemo', 'other'],
      ['useMemo', 'other'],
      [undefined, 'other'],
      [undefined, 'ambiguous'],
      [undefined, 'other'],
      ['useCallback', 'other'],
      ['useState', 'native'],
      ['useMemo', 'other'],
    ]);
  });

  it('places the original binding in the client through named and star re-exports', async () => {
    const app = await application({
      'ui/base.ts': "import { useState as local } from 'react'; export { local as cell };",
      'ui/first.ts': "export * from './base'; export * from './all';",
      'ui/second.ts': "export { useState as cell } from 'react';",
      'ui/view.ts': "export * as View from 'react';",
      'ui/all.ts': "export * from './first'; export * from './second';",
      'components/native.reactive.tsx': [
        "import { cell as draft } from '@/ui/all';",
        "import * as hooks from '@/ui/first';",
        "import { View } from '@/ui/view';",
        'export default function Native({title}:{title:string}) {',
        '  const [value, edit] = draft(title);',
        '  const [open] = hooks.cell(false);',
        '  const [extra] = View.useState(1);',
        '  return <button onClick={() => edit(title)}>{value}{String(open)}{extra}</button>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/native.client.tsx');

    expect(client).toContain('draft(title)');
    expect(client).toContain('hooks.cell(false)');
    expect(client).toContain('View.useState(1)');
    expect(output(compiled, app, 'components/native.authority.mts')).not.toMatch(
      /draft|hooks\.cell/u,
    );
  });

  it.each(['const [Field] = cell(() => Child);', 'const Field = select(() => Child, []);'])(
    'recognizes a child returned by a React factory through a re-export: %s',
    async (line) => {
      const app = await application({
        'ui/react.ts': "export {useState as cell, useMemo as select} from 'react';",
        'components/native.reactive.tsx': [
          "import {cell, select} from '@/ui/react';",
          "import {useRef, useState} from 'react';",
          'export default function Native() {',
          '  const [open] = useState(true);',
          line.replace(
            'Child',
            'function Search() { const ref = useRef(null); return <input ref={ref} />; }',
          ),
          '  return open ? <Field /> : null;',
          '}',
        ].join('\n'),
      });
      apps.push(app);
      const compiled = compile(app);

      expect(compiled.refusals).toStrictEqual([]);
      expect(output(compiled, app, 'components/native.client.tsx')).toContain('useRef(null)');
    },
  );

  it('rejects an ambiguous star export of React state', async () => {
    const app = await application({
      'ui/react.ts': "export {useState as cell} from 'react';",
      'ui/ordinary.ts': 'export const cell = (value: number) => value;',
      'ui/ambiguous.ts': "export * from './react'; export * from './ordinary';",
      'components/ambiguous.reactive.tsx':
        "import {cell} from '@/ui/ambiguous'; export default function Ambiguous(){const value = cell(1);return <p>{value}</p>}",
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals.map((error) => error.reason)).toStrictEqual([
      expect.stringContaining('ambiguous'),
    ]);
  });

  it.each([
    { alias: 'useDraft', ambiguous: false },
    { alias: 'useEffect', ambiguous: true },
  ])(
    'checks whether React itself exports the competing name $alias',
    async ({ alias, ambiguous }) => {
      const app = await application({
        'ui/aliases.ts': `export {useState as ${alias}} from 'react';`,
        'ui/barrel.ts': "export * from 'react'; export * from './aliases';",
        'components/native.reactive.tsx': [
          `import {${alias} as draft} from '@/ui/barrel';`,
          'export default function Native(){const [value]=draft(1); return <p>{value}</p>}',
        ].join('\n'),
      });
      apps.push(app);
      const compiled = compile(app);

      const conflicts = compiled.refusals.map((error) => error.reason.includes('ambiguous'));

      expect(conflicts).toStrictEqual(ambiguous ? [true] : []);

      const client = [...compiled.outputs].find(([name]) =>
        name.endsWith('/components/native.client.tsx'),
      );

      expect(client?.[1].includes('draft(1)')).toBe(ambiguous ? undefined : true);
    },
  );

  it('admits React state beside a star export of a package that has no such binding', async () => {
    const app = await application({
      '../node_modules/library/package.json': '{"name":"library","exports":"./index.mjs"}',
      '../node_modules/library/index.mjs': "export * from './labels.mjs';",
      '../node_modules/library/labels.mjs': 'export const title = "OK";',
      'ui/barrel.ts': "export * from 'react'; export * from 'library';",
      'components/native.reactive.tsx':
        "import {useState} from '@/ui/barrel'; export default function Native(){const [value]=useState(1); return <p>{value}</p>}",
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'components/native.client.tsx')).toContain('useState(1)');
  });

  it('keeps a conflicting browser package entry ambiguous', async () => {
    const app = await application({
      '../node_modules/library/package.json':
        '{"name":"library","exports":{"browser":"./browser.mjs","default":"./index.mjs"}}',
      '../node_modules/library/index.mjs': 'export const title = "OK";',
      '../node_modules/library/browser.mjs': 'export function useState(value) { return [value]; }',
      'ui/barrel.ts': "export * from 'react'; export * from 'library';",
      'components/native.reactive.tsx':
        "import {useState} from '@/ui/barrel'; export default function Native(){const [value]=useState(1); return <p>{value}</p>}",
    });
    apps.push(app);

    expect(compile(app).refusals.map((error) => error.reason)).toStrictEqual([
      expect.stringContaining('ambiguous'),
    ]);
  });

  it('refuses an optional React namespace selection through brackets', async () => {
    const app = await application({
      'ui/view.ts': "export * as View from 'react';",
      'components/optional.reactive.tsx':
        "import {View} from '@/ui/view'; export default function Optional(){ const [value] = View?.['useState'](1); return <p>{value}</p> }",
    });
    apps.push(app);

    expect(compile(app).refusals.map((error) => error.reason)).toStrictEqual([
      expect.stringContaining('unconditionally'),
    ]);
  });

  it('keeps an explicit application export on its original side', async () => {
    const app = await application({
      'ui/react.ts': "export {useState as cell} from 'react';",
      'ui/ordinary.ts': 'export const cell = (value: number) => value;',
      'ui/explicit.ts': "export * from './react'; export {cell} from './ordinary';",
      'components/explicit.reactive.tsx':
        "import {cell} from '@/ui/explicit'; export default function Explicit(){const value = cell(1);return <p>{value}</p>}",
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'components/explicit.authority.mts')).toContain('cell(1)');
  });

  it('leaves a shadowed import to the existing top-level name diagnostic', async () => {
    const app = await application({
      'ui/react.ts': "export {useState as cell} from 'react';",
      'components/shadow.reactive.tsx':
        "import {cell} from '@/ui/react'; export default function Shadow(){const run = (cell:(n:number)=>number) => cell(1);return <p>{run(n=>n)}</p>}",
    });
    apps.push(app);

    expect(compile(app).refusals.map((error) => error.reason)).toStrictEqual([
      expect.stringContaining('declared again inside it'),
    ]);
  });
});
