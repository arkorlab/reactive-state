import { describe, expect, it } from 'vitest';

import { application, type Application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A derived constructor that answers `undefined` keeps the receiver `super()` returned, as a bare `return` does. */
describe('retained derived constructors that return undefined', () => {
  const { apps, compile } = compilerApplications();
  const retained = 'keeps between calls';
  const replacement = '{n: 0, read() { return ++this.n; }}';

  it.each([
    {
      name: 'a conditional explicit undefined return keeps the superclass replacement',
      child:
        'constructor(flag = true) { super(); if (flag) return undefined; } n = 0; read() { return 2; }',
      changes: false,
    },
    {
      name: 'a parenthesized undefined return keeps the superclass replacement',
      child:
        'constructor(flag = true) { super(); if (flag) return (undefined); } n = 0; read() { return 2; }',
      changes: false,
    },
    {
      name: 'a void return keeps the superclass replacement',
      child:
        'constructor(flag = true) { super(); if (flag) return void 0; } n = 0; read() { return 2; }',
      changes: false,
    },
    {
      name: 'a name the code declares can still replace the receiver',
      child:
        'constructor(flag = true) { super(); const other = {n: 0, read() { return ++this.n; }}; if (flag) return other; } n = 0; read() { return 2; }',
      changes: true,
    },
    {
      name: 'an undefined the constructor declares can still replace the receiver',
      child:
        'constructor(flag = true) { super(); const undefined = {n: 0, read() { return ++this.n; }}; if (flag) return undefined; } n = 0; read() { return 2; }',
      changes: true,
    },
    {
      name: 'a global undefined read through the global object keeps the receiver',
      child: 'constructor() { super(); return globalThis.undefined; } n = 0; read() { return 2; }',
      changes: false,
    },
    {
      name: 'a parameter named undefined can still replace the receiver',
      child: `constructor(undefined: unknown = ${replacement}) { super(); return undefined; } n = 0; read() { return 2; }`,
      changes: true,
    },
    {
      name: 'a destructured parameter named undefined can still replace the receiver',
      child: `constructor({ undefined }: object = { undefined: ${replacement} }) { super(); return undefined; } n = 0; read() { return 2; }`,
      changes: true,
    },
    {
      name: 'a destructured local named undefined can still replace the receiver',
      child: `constructor() { super(); const { undefined } = { undefined: ${replacement} }; return undefined; } n = 0; read() { return 2; }`,
      changes: true,
    },
    {
      name: 'a catch binding named undefined can still replace the receiver',
      child: `constructor() { super(); try { throw ${replacement}; } catch (undefined) { return undefined; } } n = 0; read() { return 2; }`,
      changes: true,
    },
    {
      name: 'a module level destructured name undefined can still replace the receiver',
      before: `const { undefined } = { undefined: ${replacement} };`,
      child: 'constructor() { super(); return undefined; } n = 0; read() { return 2; }',
      changes: true,
    },
    {
      name: 'an import named undefined can still replace the receiver',
      before: "import { source as undefined } from './undefined-source';",
      modules: { 'domain/undefined-source.ts': `export const source = ${replacement};` },
      child: 'constructor() { super(); return undefined; } n = 0; read() { return 2; }',
      changes: true,
    },
  ])('$name', async ({ before = '', child, changes, modules }) => {
    const app = await fixture(
      `${before} class Base { constructor() { return {read() { return 1; }}; } } class Counter extends Base { ${child} } const counter = new Counter(); export function label(value: string) { return value + counter.read(); }`,
      modules,
    );
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
      changes ? [true] : [],
    );
  });
});

async function fixture(
  source: string,
  modules: Readonly<Record<string, string>> = {},
): Promise<Application> {
  return application({
    ...modules,
    'domain/undefined-return.ts': source,
    'components/undefined-return.reactive.tsx': [
      "import { useReactiveState } from 'framework/react';",
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import { label } from '@/domain/undefined-return';",
      'export default function UndefinedReturn({projectId, first}: {projectId: string; first: string}) {',
      '  const [selected, setSelected] = useReactiveState(first);',
      '  return <section><button onClick={() => setSelected(first)}>reset</button><TodoCommands projectId={projectId} id={label(selected)} /></section>;',
      '}',
    ].join('\n'),
  });
}
