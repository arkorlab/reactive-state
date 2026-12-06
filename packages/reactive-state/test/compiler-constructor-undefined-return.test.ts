import { describe, expect, it } from 'vitest';

import { application, type Application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A derived constructor that answers `undefined` keeps the receiver `super()` returned, as a bare `return` does. */
describe('retained derived constructors that return undefined', () => {
  const { apps, compile } = compilerApplications();
  const retained = 'keeps between calls';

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
  ])('$name', async ({ child, changes }) => {
    const app = await fixture(
      `class Base { constructor() { return {read() { return 1; }}; } } class Counter extends Base { ${child} } const counter = new Counter(); export function label(value: string) { return value + counter.read(); }`,
    );
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
      changes ? [true] : [],
    );
  });
});

async function fixture(source: string): Promise<Application> {
  return application({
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
