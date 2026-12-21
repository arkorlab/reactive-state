import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const INVOKE = 'function invoke(seed: () => unknown) { return seed(); }';
const FORWARD = 'function forward(seed: () => unknown) { return invoke(seed); }';
const CLOCK = '() => Date.now()';
const LATE_PAIR = `function readPairs(items) { return Array.from(items, ([, read]) => read()); }
  function later(task) { return task(); }
  return [readPairs(new Map([[0, () => 42]])), later(() => readPairs(new Map([[1, makeItem]])))];`;

describe('helpers called while React initializes local state', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    { body: LATE_PAIR, argument: CLOCK, shared: false },
    { body: LATE_PAIR, argument: '() => 42', shared: true },
    {
      body: 'function read(items) { return items.forEach(item => item()); } function later(task) { return task(); } return [read(new Set([() => 42])), later(() => read(new Set([makeItem])))];',
      argument: '() => Date.now()',
      shared: false,
    },
    {
      body: 'const items = []; items.push(makeItem); return items.forEach(fn => fn());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'const items = []; const alias = items; alias.splice(0, 0, makeItem); return items.map(fn => fn());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'const items = []; items.push(makeItem); return items.forEach(fn => fn());',
      argument: '() => 42',
      shared: true,
    },
    {
      body: 'const items = []; function visit() { items.forEach(fn => fn()); items.push(makeItem); } visit(); return visit();',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'return Array.from(new Set([makeItem]), make => make());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'return Array.from(new Set([makeItem]), make => make());',
      argument: '() => 42',
      shared: true,
    },
    {
      body: 'return Array.from(new Map([[0, makeItem]]), ([,make]) => make());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'const map = new Map(); map.set(makeItem, 0); return Array.from(map, (entry) => entry[0]());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'const options = []; options.push(makeItem); function read(source) { return Array.from(source, fn => fn()); } return [read(new Set()), read(options)];',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'return Array.from(new Set([makeItem]).values(), fn => fn());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'return Array.from(new Map([[makeItem, () => 42]]).keys(), fn => fn());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'const iter = new Map([[0, makeItem]]).entries(); return Array.from(iter, ([, fn]) => fn());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'return Array.from(new Set([makeItem]).entries(), ([first]) => first());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'const map = new Map(); const iter = map.values(); map.set(0, makeItem); return Array.from(iter, fn => fn());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function read(readers) { return Object.values(readers).map(fn => fn()); } return read({ initial: makeItem });',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function read(readers) { return Object.values(readers).map(fn => fn()); } return read({ initial: makeItem });',
      argument: '() => 42',
      shared: true,
    },
    {
      body: 'return Object.entries({ initial: makeItem }).map(([,fn]) => fn());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'const records = {}; records.initial = makeItem; return Object.values(records).map(fn => fn());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function collect(readers) { for (const [, read] of readers) read(); } return collect(new Map([[0, makeItem]]));',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function collect() { const map = new Map(); const readers = map.values(); map.set(0, makeItem); for (const read of readers) read(); } return collect();',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function collect(readers) { for (const read of readers) read(); } function makeSet() {return new Set([makeItem]);} return collect(makeSet());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function collect(readers) { const values = []; for (const read of readers) values.push(read()); return values; } return collect(new Set([makeItem]));',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function collect(readers) { const values = []; for (const read of readers) values.push(read()); return values; } return collect(new Set([makeItem]));',
      argument: '() => 42',
      shared: true,
    },
    {
      body: 'function collect(readers) { const values = []; for (const read of readers) values.push(read()); return values; } return collect(new Map([[0, makeItem]]).values());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function run(readers) { const values = []; for (const read of readers) values.push(read()); return values; } return run([() => 42, makeItem]);',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function run(readers) { for (const read of readers) read(); } return run([makeItem]);',
      argument: '() => 42',
      shared: true,
    },
    {
      body: 'function run(readers) { for (const { read: callback } of readers) callback(); } return run([{ read: makeItem }]);',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function makeSet() { return new Set([makeItem]); } return Array.from(makeSet(), fn => fn());',
      argument: CLOCK,
      shared: false,
    },
    {
      body: 'function makeSet() { return new Set([makeItem]); } return Array.from(makeSet(), fn => fn());',
      argument: '() => 42',
      shared: true,
    },
    { body: 'return values.map(makeItem);', argument: '() => Date.now()', shared: false },
    { body: 'return values.map(makeItem);', argument: '(key: string) => key', shared: true },
    { body: "return ['a','b'].map(makeItem);", argument: '() => Date.now()', shared: false },
    {
      body: "return ['a','b'].map(makeItem);",
      argument: '(key: string) => key.toUpperCase()',
      shared: true,
    },
    { body: 'return [makeItem].map(item => item());', argument: '() => Date.now()', shared: false },
    {
      body: 'return [makeItem].forEach(item => item());',
      argument: '() => Date.now()',
      shared: false,
    },
    { body: 'return [1].reduce(makeItem, 0);', argument: '() => Date.now()', shared: false },
    { body: 'return [2,1].toSorted(makeItem);', argument: '() => Date.now()', shared: false },
    {
      body: 'return Array.from([makeItem], item => item());',
      argument: '() => Date.now()',
      shared: false,
    },
    {
      body: 'return {map(fn) {return fn();}}.map(makeItem);',
      argument: '() => Date.now()',
      shared: false,
    },
  ])('judges a synchronous array callback in $body (%#)', async ({ body, argument, shared }) => {
    const app = await application({
      'hooks/use-items.ts': [
        "import {useState} from 'react';",
        'export function useItems(makeItem, values: readonly string[]) {',
        `return useState(() => { ${body} }); }`,
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {useItems} from '@/hooks/use-items';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        `const [items] = useItems(${argument}, projectId.split(","));`,
        'return <p>{String(items)} {projectId}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(
      result.manifest?.routes.find((route) => route.route === '/boards/[projectId]'),
    ).toMatchObject({ shared });
  });

  it.each([{ initializer: "['a'].map(() => Date.now())", shared: false }])(
    'judges the inline native state initializer $initializer',
    async ({ initializer, shared }) => {
      const app = await application({
        'components/public-board.reactive.tsx': [
          "import {useState} from 'react';",
          'export default function PublicBoard({projectId}: {projectId: string}) {',
          `const [items] = useState(() => ${initializer});`,
          'return <p>{String(items)} {projectId}</p>; }',
        ].join('\n'),
      });
      apps.push(app);
      const result = compile(app);

      expect(result.refusals).toStrictEqual([]);
      expect(
        result.manifest?.routes.find((route) => route.route === '/boards/[projectId]'),
      ).toMatchObject({ shared });
    },
  );

  it.each([
    {
      initializer: '() => options.initialize()',
      local: 'const options = {read: initial, initialize: function () {return this.read();}};',
      shared: false,
    },
    {
      initializer: '() => options.initialize()',
      local:
        'const options = {read: 0 as number | (() => unknown), initialize() {this.read = initial; return this.read();}};',
      shared: false,
    },
    {
      initializer: '() => options.initialize()',
      local: 'const options = {read: initial, initialize() {return this.read();}};',
      shared: false,
    },
    {
      initializer: 'initialize',
      local: 'let initialize = () => 0; if (enabled) initialize = initial;',
      shared: false,
    },
    {
      initializer: 'initialize',
      local: 'let initialize = () => 0; if (enabled) initialize = initial;',
      shared: true,
      argument: '() => 42',
    },
    { initializer: 'initialize', local: 'let initialize = initial;', shared: false },
    {
      initializer: 'initialize',
      local: 'let initialize; if (enabled) ({ read: initialize } = { read: initial });',
      shared: false,
    },
    {
      initializer: 'initialize',
      local: 'let initialize = () => 0; function change() {initialize = initial;} change();',
      shared: false,
    },
    { initializer: '() => invoke(initial)', shared: false },
    { initializer: 'value', local: 'const value = memo(initial, []);', shared: false },
    { initializer: 'memo(initial, [])', shared: true, argument: '() => 42' },
    { initializer: 'React.useMemo(initial, [])', shared: false },
    { initializer: 'fromBarrel(initial, [])', shared: false },
    { initializer: 'fromBarrel(initial, [])', shared: false, argument: '() => () => Date.now()' },
    { initializer: 'React.useCallback(initial, [])', shared: false },
    {
      initializer: 'reduced',
      local:
        'const [reduced] = React.useReducer((value: number) => value, initial, seed => seed());',
      shared: false,
    },
    {
      initializer: 'stamp',
      local: 'const stamp = React.useSyncExternalStore(() => () => {}, () => 42, initial);',
      shared: false,
    },
    { initializer: '() => invoke(initial)', shared: true, argument: '() => 42' },
    { initializer: '() => initial`Welcome`', shared: false },
    { initializer: '() => initial`Welcome`', argument: '() => "hello"', shared: true },
    {
      initializer: `() => format\`Welcome \${initial}\``,
      helpers: 'function format(text, read) { return read(); }',
      shared: false,
    },
    { initializer: 'initial`Welcome`', argument: '() => () => Date.now()', shared: false },
    {
      initializer: '() => new initial()',
      argument: 'class { constructor() { Date.now(); } }',
      shared: false,
    },
    {
      initializer: 'initialize',
      local:
        'function initialize(seed = initial) { return seed(); } const [first] = useState(() => initialize(() => 42));',
      shared: false,
    },
    { initializer: 'lazy', local: 'function lazy() { return forward(initial); }', shared: false },
    { initializer: '() => relay(initial)', imported: true, shared: false },
    { initializer: '() => relay(initial)', imported: true, shared: true, argument: '() => 42' },
    {
      initializer: '() => factory()(initial)',
      helpers: 'function factory() { return invoke; }',
      shared: false,
    },
    {
      initializer: '() => helpers.at(0)!(initial)',
      local: 'const helpers = [invoke];',
      shared: false,
    },
    { initializer: '() => [invoke(() => 42), forward(initial)]', shared: false },
    {
      initializer: '() => visit(initial, true)',
      helpers:
        'function visit(seed: () => unknown, again: boolean): unknown { return again ? visit(seed, false) : seed(); }',
      shared: false,
    },
  ])(
    'judges $initializer with $argument as shared=$shared (%#)',
    async ({ initializer, local = '', helpers = '', imported, argument = CLOCK, shared }) => {
      const app = await application({
        'hooks/calculation.ts': "export { useMemo as fromBarrel } from 'react';",
        'hooks/invoke.ts': `export ${INVOKE}`,
        'hooks/helpers.ts': "export {invoke as relay} from './invoke';",
        'hooks/use-clock.ts': [
          "import React, { useMemo as memo, useState } from 'react';",
          "import { fromBarrel } from './calculation';",
          ...(imported === true ? ["import {relay} from './helpers';"] : []),
          INVOKE,
          FORWARD,
          helpers,
          'export function useClock(initial: () => unknown, enabled = true) {',
          local,
          `return useState(${initializer}); }`,
        ].join('\n'),
        'components/public-board.reactive.tsx': [
          "import {useClock} from '@/hooks/use-clock';",
          'export default function PublicBoard({projectId}: {projectId: string}) {',
          `const [stamp] = useClock(${argument}, projectId === "enabled");`,
          'return <p>{String(stamp)} {projectId}</p>; }',
        ].join('\n'),
      });
      apps.push(app);
      const result = compile(app);

      expect(result.refusals).toStrictEqual([]);
      expect(
        result.manifest?.routes.find((route) => route.route === '/boards/[projectId]'),
      ).toMatchObject({ shared });
    },
  );
});
