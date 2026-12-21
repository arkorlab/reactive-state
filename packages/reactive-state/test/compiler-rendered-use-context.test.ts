import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('reading context inside a rendered native hook subtree', () => {
  const { apps, compile } = compilerApplications();
  const provider = '<Clock.Provider value={read}><Panel /></Clock.Provider>';
  const shorthand = '<Clock value={read}><Panel /></Clock>';
  const sibling =
    '<><Clock value={read}><Panel /></Clock><Clock value={() => 7}><Panel /></Clock></>';
  const separate = '<Clock value={read}><Other value={() => 7}><Panel /></Other></Clock>';
  const fixedSibling =
    '<><Clock.Provider value={read}><button>Ready</button></Clock.Provider><Panel /></>';
  const imported = "import {Clock} from './clock';";
  const use = 'return <time>{useClock(Clock)()}</time>;';

  it.each([
    { tree: provider, body: 'return <time>{useClock(Clock)()}</time>;', shared: false },
    {
      tree: shorthand,
      body: 'const callback = useClock(Clock); return <time>{callback()}</time>;',
      shared: false,
    },
    { tree: sibling, body: 'return <time>{useClock(Clock)()}</time>;', shared: false },
    { tree: fixedSibling, body: use, context: imported, shared: false },
    {
      tree: '<>{template}<Panel /></>',
      body: use,
      context:
        'const Clock = createContext(() => 7); export const template = <Clock.Provider value={() => 3}><button>Ready</button></Clock.Provider>;',
      shared: false,
    },
    {
      tree: fixedSibling,
      body: use,
      context:
        'const Clock = createContext(() => 7); export function Boundary({children, value}: {children: React.ReactNode, value: () => number}) { return <Clock value={value}>{children}</Clock>; }',
      shared: false,
    },
    { tree: separate, body: 'return <time>{useClock(Clock)()}</time>;', shared: false },
    { tree: '<Panel />', body: use, context: imported, shared: false },
    { tree: provider, body: use, context: imported, shared: false },
    { tree: provider, body: 'return <time>{useClockReader()()}</time>;', shared: false },
    {
      tree: '<Panel />',
      body: use,
      context: 'const Clock = createContext(() => Date.now());',
      shared: false,
    },
    { tree: 'createElement(Clock.Provider, {value: read}, <Panel />)', body: use, shared: false },
    { tree: '<Clock.Provider value={read}><Bridge /></Clock.Provider>', body: use, shared: false },
    { tree: provider, body: 'return <time>{use(Clock)()}</time>;', shared: false },
    {
      tree: '<Clock value={{read}}><Panel /></Clock>',
      context: 'const Clock = createContext({read: () => 3});',
      body: 'return <time>{useClock(Clock).read()}</time>;',
      shared: false,
    },
  ])(
    'evaluates $body below $tree with $context',
    async ({ tree, body, shared, context = 'const Clock = createContext(() => 3);' }) => {
      const app = await application({
        'hooks/clock.ts':
          "import {createContext} from 'react'; export const Clock = createContext(() => 3);",
        'hooks/use-panel.tsx': [
          "import {createContext, createElement, use, useContext as useClock, useState} from 'react';",
          context,
          'const Other = createContext(() => 4);',
          'const stablePromise = Promise.resolve(3);',
          'function useClockReader() { return useClock(Clock); }',
          'function Bridge() { return <Panel />; }',
          `function Panel() { ${body} }`,
          'export function usePanel(read: () => number) {',
          '  const [open] = useState(true);',
          `  return open ? ${tree} : null;`,
          '}',
        ].join('\n'),
        'components/public-board.reactive.tsx': [
          "import {usePanel} from '@/hooks/use-panel';",
          'export default function PublicBoard({projectId}: {projectId: string}) {',
          '  const panel = usePanel(() => Date.now());',
          '  return <main>{projectId}{panel}</main>;',
          '}',
        ].join('\n'),
      });
      apps.push(app);
      const result = compile(app);

      expect(result.refusals).toStrictEqual([]);
      expect(
        result.manifest?.routes.find((entry) => entry.route === '/boards/[projectId]'),
      ).toMatchObject({ shared });
    },
  );
});
