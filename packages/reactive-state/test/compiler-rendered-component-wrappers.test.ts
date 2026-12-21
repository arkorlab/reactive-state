import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('the first render of a React component wrapper returned by a hook', () => {
  const { apps, compile } = compilerApplications();
  const reader = '({read}) => <span>{read()}</span>';
  const render = '<Panel read={read} />';
  const stable = '() => <span>Ready</span>';
  const imports =
    "import React, {memo as wrap, forwardRef} from 'react'; import * as R from 'react';";

  it.each([
    { panel: `wrap(${reader})`, render, shared: false },
    { panel: `React.memo(${reader})`, render, caller: '() => 1', shared: true },
    { panel: `R.memo(React.memo(${reader}))`, render, shared: false },
    {
      panel: `wrap(${stable}, (() => { Date.now(); return () => true; })())`,
      render,
      shared: false,
    },
    {
      panel: `wrap(${stable}, read)`,
      render,
      local: 'const wrap = (view, check) => { check(); return view; };',
      shared: false,
    },
    {
      panel: 'wrap(R.forwardRef((props, ref) => <span>{ref?.()}</span>))',
      render: '<Panel ref={read} />',
      shared: false,
    },
    { panel: `R.memo(${reader})`, render, imported: true, shared: false },
    {
      panel: 'flag ? wrap(Body) : forwardRef(Body)',
      local: 'const Body = (props, ref) => <span>{props.ref?.()}</span>;',
      render: '<Panel ref={read} />',
      shared: false,
    },
    {
      panel: 'flag ? forwardRef(Body) : wrap(Body)',
      local: 'const Body = (props, ref) => <span>{props.ref?.()}</span>;',
      render: '<Panel ref={read} />',
      shared: false,
    },
  ])('checks $panel when returning $render (shared=$shared)', async (variant) => {
    const declaration = `const Panel = ${variant.panel};`;
    const app = await application({
      ...(variant.imported === true && { 'panels.tsx': `${imports}\nexport ${declaration}` }),
      'hooks/use-panel.tsx': [
        "import {useState} from 'react';",
        variant.imported === true ? "import {Panel} from '@/panels';" : imports,
        variant.imported === true || variant.local !== undefined ? '' : declaration,
        'export function usePanel(read: () => number, flag: boolean) {',
        variant.local === undefined ? '' : [variant.local, declaration].join('\n'),
        '  const [show] = useState(true);',
        `  return show ? ${variant.render} : null; }`,
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {usePanel} from '@/hooks/use-panel';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        `  const panel = usePanel(${variant.caller ?? '() => Date.now()'}, projectId === "preview");`,
        '  return <main>{projectId}{panel}</main>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);
    const route = result.manifest?.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(result.refusals).toStrictEqual([]);
    expect(route).toMatchObject({ shared: variant.shared });
  });
});
