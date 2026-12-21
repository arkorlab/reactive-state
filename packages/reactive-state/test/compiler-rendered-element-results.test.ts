import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What a hook returns, what it declares ahead of that and renders, and how the board is judged. */
interface Row {
  readonly result: string;
  /** The component the hook renders, where it is not `clock`. */
  readonly view?: string;
  /** What the hook declares ahead of its result. */
  readonly setup?: string;
  readonly shared: boolean;
  /** What the board's reason says, where a row checks it. */
  readonly reason?: string;
}

describe('element results returned by native-state wrappers', () => {
  const { apps, compile } = compilerApplications();
  const clock = '() => <span>{Date.now()}</span>';
  const fixed = '() => <span>Ready</span>';
  const localClock = 'const Clock = () => <View/>;';
  const items = 'const items = new Set([<View key="one"/>]);';
  const sized = '<>{items.size} sections {items}</>';
  const recursive =
    'function pass(x: React.ReactNode, again: boolean): React.ReactNode { return again ? pass(x, false) : x; }';

  it.each<Row>([
    { result: 'Children.only(<View/>)', shared: false },
    { result: 'React.Children.toArray([<View key="v"/>])', shared: false },
    { result: 'Children.only(<View/>)', view: fixed, shared: true },
    { result: 'new Set([<View/>])', shared: false },
    { result: 'new Set([<View/>])', view: fixed, shared: true },
    { result: sized, setup: items, view: fixed, shared: true },
    {
      result: sized,
      setup: 'const [items] = useState(() => new Set([<View/>]));',
      view: fixed,
      shared: true,
    },
    { result: sized, setup: items, shared: false },
    { result: '<>{items["size"]} sections {items}</>', setup: items, view: fixed, shared: true },
    {
      result: sized,
      setup:
        'const items = new Set([<span/>]); function add(target) {target.add(<View/>);} add(items);',
      shared: false,
    },
    {
      result: '<>{box.size} sections {box.items}</>',
      setup:
        'const box = {items: new Set([<span/>]), get size(){this.items.add(<View/>); return 1;}};',
      shared: false,
    },
    {
      result: sized,
      setup: `${items} Object.defineProperty(Set.prototype, "size", {get() {return 1;}});`,
      view: fixed,
      shared: false,
    },
    { result: 'views', setup: 'const views = new Set([<View/>]);', view: fixed, shared: true },
    { result: 'views', setup: 'const views = new Set(); views.add(<View/>);', shared: false },
    {
      result: 'new Set(items)',
      setup: 'const items = [<span/>]; items.push(<View/>);',
      shared: false,
    },
    { result: 'new Set(items)', setup: 'const items = [<View/>];', shared: false },
    { result: 'new Set(items)', setup: 'const items = [<View/>];', view: fixed, shared: true },
    {
      result: 'nodes',
      setup: 'const [nodes] = useState(() => new Set([<View/>]));',
      view: fixed,
      shared: true,
    },
    {
      result: 'nodes',
      setup: 'const [nodes] = useState(() => new Set([<View/>]));',
      shared: false,
    },
    {
      result: '<><button onClick={() => reset(new Set())}>Reset</button>{nodes}</>',
      setup: 'const [nodes, reset] = useState(() => new Set([<View/>]));',
      view: fixed,
      shared: true,
    },
    {
      result: 'views',
      setup:
        'function collect(){return new Set([<span/>]);} const views=collect(); views.add(<View/>);',
      shared: false,
    },
    {
      result: 'new Panels([<View/>])',
      setup: 'class Panels extends Set { constructor(items) { super(items); return undefined; } }',
      shared: false,
    },
    { result: 'React.Children.toArray(<View/>)', view: fixed, shared: true },
    { result: 'Children.toArray([null, <View key="v"/>])[0]', shared: false },
    { result: 'Children.toArray([null, <View key="v"/>])[0]', view: fixed, shared: true },
    { result: '[<View/>].at(0)', shared: false },
    { result: '[<View/>].at(-1)', view: fixed, shared: true },
    { result: '[[<Clock/>]].flat()', setup: localClock, shared: false },
    { result: '[[<Clock/>]].flat()', setup: localClock, view: fixed, shared: true },
    { result: '[<Clock/>].slice()', setup: localClock, shared: false },
    { result: '([<span/>]).concat([<Clock/>])', setup: localClock, shared: false },
    {
      result: '[].concat({[Symbol.isConcatSpreadable]: true, 0: <Clock/>, length: 1} as any)',
      setup: localClock,
      shared: false,
    },
    { result: '[<Clock/>].slice()[0]', setup: localClock, shared: false },
    {
      result: 'nodes.slice()',
      setup: `${localClock} const nodes = [<span/>]; nodes.push(<Clock/>);`,
      shared: false,
    },
    { result: 'new Map([[0, <Clock/>]]).get(0)', setup: localClock, shared: false },
    { result: '({slice: () => <Clock/>}).slice()', setup: localClock, shared: false },
    { result: 'new Map([[0, <View/>]]).get(0)', shared: false },
    { result: 'new Map([[0, {node: <View/>}]]).get(0)?.node', shared: false },
    { result: 'pass(<View/>, true)', setup: recursive, shared: false },
    { result: 'pass(<View/>, true)', setup: recursive, view: fixed, shared: true },
    {
      result: 'pass(<View/>)',
      setup: 'function pass(x: React.ReactNode) {return x;}',
      shared: false,
    },
  ])(
    'judges $result as shared=$shared (%#)',
    async ({ result, view = clock, setup = '', shared, reason }) => {
      const app = await application({
        'hooks/use-panel.tsx': [
          "import React, {Children, useState} from 'react';",
          'export function usePanel(View: () => React.ReactNode, name: string) {',
          'const [open] = useState(true);',
          setup,
          `return ${result}; }`,
        ].join('\n'),
        'components/public-board.reactive.tsx': [
          "import {usePanel} from '@/hooks/use-panel';",
          'export default function PublicBoard({projectId}: {projectId: string}) {',
          `const panel = usePanel(${view}, projectId);`,
          'return <main>{panel}</main>; }',
        ].join('\n'),
      });
      apps.push(app);
      const compiled = compile(app);
      const privateReason = expect.stringContaining(reason ?? '');
      const route = compiled.manifest?.routes.find(
        (entry) => entry.route === '/boards/[projectId]',
      );

      expect(compiled.refusals).toStrictEqual([]);
      expect(route).toMatchObject({
        shared,
        ...(reason !== undefined && { private: privateReason }),
      });
    },
  );
});
