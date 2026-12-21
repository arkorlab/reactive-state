import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

function provide(child: string): string {
  return ['<Clock.Provider value={read}>', child, '</Clock.Provider>'].join('');
}

describe('the argument supplied to a rendered context Consumer', () => {
  const { apps, compile } = compilerApplications();
  const consume = '<Clock.Consumer>{value => <time>{value()}</time>}</Clock.Consumer>';
  const imported = "import {Clock} from './clock';";

  it.each([
    { tree: provide(consume), shared: false },
    { tree: provide(consume), read: '() => 7', shared: true },
    { tree: consume, context: imported, shared: false },
    { tree: provide(consume), context: imported, shared: false },
    {
      tree: '<><Clock value={() => 7}>{item}</Clock><Clock value={read}>{item}</Clock></>',
      shared: false,
    },
    {
      tree: provide('{createElement(Clock.Consumer, {children: value => <time>{value()}</time>})}'),
      shared: false,
    },
    {
      tree: '<Clock value={{read}}><Clock.Consumer>{({read: next}) => <time>{next()}</time>}</Clock.Consumer></Clock>',
      context: 'const Clock = createContext({read: () => 3});',
      shared: false,
    },
  ])('checks $tree (shared=$shared)', async (variant) => {
    const app = await application({
      'hooks/clock.ts':
        "import {createContext} from 'react'; export const Clock = createContext(() => 3);",
      'hooks/use-panel.tsx': [
        "import {createContext, createElement, useState} from 'react';",
        variant.context ?? 'const Clock = createContext(() => 3);',
        'export function usePanel(read: () => number) {',
        '  const [open] = useState(true);',
        `  const item = ${consume};`,
        `  return open ? ${variant.tree} : null; }`,
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {usePanel} from '@/hooks/use-panel';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        `  const panel = usePanel(${variant.read ?? '() => Date.now()'});`,
        '  return <main>{projectId}{panel}</main>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(
      result.manifest?.routes.find((entry) => entry.route === '/boards/[projectId]'),
    ).toMatchObject({ shared: variant.shared });
  });
});
