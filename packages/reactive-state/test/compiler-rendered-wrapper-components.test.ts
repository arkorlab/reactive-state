import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('rendering components returned by native-state wrappers', () => {
  const { apps, compile } = compilerApplications();
  const clock = '() => <span>{Date.now()}</span>';
  const panel = 'return open ? <View /> : null;';

  const block = '{ const [open] = useState(true); return open ? <View /> : null; }';
  const implicit = 'useState(true)[0] ? <View /> : null';
  const reads = '({read}) => <span>{read?.()}</span>';

  it.each([
    { body: block, view: reads, read: '() => Date.now()', shown: '{copy}', shared: false },
    { body: implicit, view: reads, read: '() => Date.now()', shown: '{copy}', shared: false },
    { body: implicit, view: reads, read: '() => 7', shown: '{copy}', shared: true },
  ])('checks a parameterless hook returning $body with $view in $shown', async (variant) => {
    const app = await application({
      'hooks/use-panel.tsx': [
        "import {useState} from 'react';",
        `const View = ${variant.view};`,
        `export const usePanel = () => ${variant.body};`,
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {cloneElement} from 'react';",
        "import {usePanel} from '@/hooks/use-panel';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        '  const panel = usePanel();',
        `  const copy = panel && cloneElement(panel, {read: ${variant.read}});`,
        ['  return <main>{projectId}', variant.shown, '</main>; }'].join(''),
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    const route = result.manifest?.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(route).toMatchObject({ shared: variant.shared });
  });

  it.each([
    { panel, view: clock, rendered: '{panel}', shared: false },
    {
      panel,
      view: 'function Clock() { const value = Date.now(); return <span>{value}</span>; }',
      rendered: '{panel}',
      shared: false,
    },
    {
      panel: 'return <View read={read} />;',
      view: '({read}) => <span>{read?.()}</span>',
      rendered: '{panel}',
      shared: false,
    },
    {
      panel: 'return <main children={<View />} />;',
      view: clock,
      rendered: '{panel}',
      shared: false,
    },
    {
      panel: 'return <main {...{children: <View />}} />;',
      view: clock,
      rendered: '{panel}',
      shared: false,
    },
    {
      panel,
      view: '([undefined, () => <span>{Date.now()}</span>].at(1)!)',
      rendered: '{panel}',
      shared: false,
    },
    {
      panel: 'return [1, 2].map(() => <View />);',
      view: clock,
      rendered: '{panel}',
      shared: false,
    },
    {
      panel: 'return <main children={<View />}>{/* empty */}</main>;',
      view: clock,
      rendered: '{panel}',
      shared: false,
    },
    {
      panel:
        'function Last({children}: {children: React.ReactNode[]}) {return children[1];} return <Last>First<View /></Last>;',
      view: clock,
      rendered: '{panel}',
      shared: false,
    },
    {
      panel: 'return <><section><View /></section></>;',
      view: clock,
      rendered: '{panel}',
      shared: false,
    },
  ])('checks a $shared shared render of $panel with $view in $rendered', async (variant) => {
    const app = await application({
      'hooks/use-panel.tsx': [
        "import {useState} from 'react';",
        'type Options = {read?: () => number; label?: string};',
        'export function usePanel(View: (props: Options) => React.ReactNode, read: () => number) {',
        '  const [open] = useState(true);',
        variant.panel,
        '}',
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {usePanel} from '@/hooks/use-panel';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        `  const panel = usePanel(${variant.view}, () => Date.now());`,
        ['  return <main>{projectId}', variant.rendered, '</main>; }'].join(''),
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    const route = result.manifest?.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(result.refusals).toStrictEqual([]);
    expect(route).toMatchObject({ shared: variant.shared });
  });
});
