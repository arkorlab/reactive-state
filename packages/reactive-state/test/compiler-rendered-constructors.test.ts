import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('source constructors reached during native state initialization', () => {
  const { apps, compile } = compilerApplications();
  const clock = '() => Date.now()';
  const seed = '() => new Box(read).value';
  const eager = 'constructor(read: () => number) { this.value = read(); }';
  const task = 'class Task extends Promise<number> {}';
  const executor =
    '() => {let stamp = 0; new Task(resolve => {stamp = read(); resolve(stamp);}); return stamp;}';
  const forwarded = '() => {new Task(read); return 0;}';

  it.each([
    { seed, body: eager, argument: clock, shared: false },
    { seed, body: eager, argument: clock, shared: false, imported: true },
    { seed, body: eager, argument: '() => 42', shared: true, imported: true },
    { seed, body: eager, argument: '() => 42', shared: true },
    {
      seed: '() => new Box(() => 42).value + new Box(read).value',
      body: eager,
      argument: clock,
      shared: false,
    },
    { seed: executor, declared: task, argument: clock, shared: false },
    { seed: forwarded, declared: task, argument: clock, shared: false },
    { seed: forwarded, declared: task, argument: '() => 7', shared: true },
    {
      seed: forwarded,
      declared:
        'class Parent extends Promise<number> {} class Child extends Parent {} const Task = Child;',
      argument: clock,
      shared: false,
    },
  ])(
    'checks $seed with $argument (%#)',
    async ({ seed: initial, body = '', declared, argument, shared, imported = false }) => {
      const declaration = declared ?? `class Box { value; ${body} }`;
      const app = await application({
        ...(imported && { 'hooks/box.ts': `export ${declaration}` }),
        'hooks/use-value.ts': [
          "import {useState} from 'react';",
          imported ? "import {Box as Imported} from './box'; const Box = Imported;" : declaration,
          `export function useValue(read: () => number) {return useState(${initial});}`,
        ].join('\n'),
        'components/public-board.reactive.tsx': [
          "import {useState} from 'react';",
          "import {useValue} from '@/hooks/use-value';",
          'export default function Board({projectId}: {projectId: string}) {',
          ...(initial === forwarded
            ? [
                'const [value, setValue] = useState(0);',
                `const [seed] = useValue(() => {const next = (${argument})(); setValue(next); return next;});`,
              ]
            : [`const [value] = useValue(${argument});`]),
          'return <p>{typeof value === "number" ? value : "ready"} {projectId}</p>; }',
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
