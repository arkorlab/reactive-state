import { describe, expect, it } from 'vitest';

import { application, type Application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A prototype a derived constructor gives the replacement `super()` returned cannot take away a method the replacement owns. */
describe('retained derived constructors that write the prototype of a replacement with own methods', () => {
  const { apps, compile } = compilerApplications();
  const retained = 'keeps between calls';
  const base =
    'class Base { constructor() { return { n: 0, get() { return 1; }, bump() { return ++this.n; } }; } } class Child extends Base { n = 0; record(value: string) { this.n = value.length; } peek() { return this.n; } ';

  it.each([
    {
      name: 'Object.setPrototypeOf leaves a pure own method of the replacement known',
      child: 'constructor() { super(); Object.setPrototypeOf(this, Child.prototype); }',
      call: 'counter.get()',
      changes: false,
    },
    {
      name: 'Reflect.setPrototypeOf leaves a pure own method of the replacement known',
      child: 'constructor() { super(); Reflect.setPrototypeOf(this, Child.prototype); }',
      call: 'counter.get()',
      changes: false,
    },
    {
      name: 'a __proto__ assignment leaves a pure own method of the replacement known',
      child: 'constructor() { super(); (this as any).__proto__ = Child.prototype; }',
      call: 'counter.get()',
      changes: false,
    },
    {
      name: 'new.target.prototype leaves a pure own method of the replacement known',
      child: 'constructor() { super(); Object.setPrototypeOf(this, new.target.prototype); }',
      call: 'counter.get()',
      changes: false,
    },
    {
      name: 'a public method of the class with the name of a pure own method does not replace it',
      child:
        'constructor() { super(); Object.setPrototypeOf(this, Child.prototype); } get() { return ++this.n; }',
      call: 'counter.get()',
      changes: false,
    },
    {
      name: 'an own method of the replacement that writes this is still refused',
      child: 'constructor() { super(); Object.setPrototypeOf(this, Child.prototype); }',
      call: 'counter.bump()',
      changes: true,
    },
    {
      name: 'a method the constructor installs that writes this is still refused',
      child:
        'constructor() { super(); this.get = () => ++this.n; Object.setPrototypeOf(this, Child.prototype); }',
      call: 'counter.get()',
      changes: true,
    },
    {
      name: 'a public method of the class that writes this is still refused',
      child: 'constructor() { super(); Object.setPrototypeOf(this, Child.prototype); }',
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'a pure public method of the class is still refused, because it is no own method',
      child: 'constructor() { super(); Object.setPrototypeOf(this, Child.prototype); }',
      call: 'counter.peek()',
      changes: true,
    },
    {
      name: 'a method no class declares is still refused where a prototype is written',
      child: 'constructor() { super(); Object.setPrototypeOf(this, Child.prototype); }',
      call: '(counter as any).missing()',
      changes: true,
    },
  ])('$name', async ({ child, call, changes }) => {
    const app = await fixture(
      `${base}${child} } const counter = new Child(); export function label(value: string) { ${call}; return value; }`,
    );
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
      changes ? [true] : [],
    );
  });

  it.each([
    { call: 'counter.get()', changes: false },
    { call: 'counter.record(value)', changes: true },
    { call: 'counter.bump()', changes: true },
  ])(
    'reads $call of a descendant of the class that writes the prototype',
    async ({ call, changes }) => {
      const app = await fixture(
        `class Base { constructor() { return { n: 0, get() { return 1; }, bump() { return ++this.n; } }; } } class Middle extends Base { n = 0; constructor() { super(); Object.setPrototypeOf(this, Middle.prototype); } record(value: string) { this.n = value.length; } } class Child extends Middle {} const counter = new Child(); export function label(value: string) { ${call}; return value; }`,
      );
      apps.push(app);

      expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
        changes ? [true] : [],
      );
    },
  );
});

async function fixture(source: string): Promise<Application> {
  return application({
    'domain/prototype-own-methods.ts': source,
    'components/prototype-own-methods.reactive.tsx': [
      "import { useReactiveState } from 'framework/react';",
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import { label } from '@/domain/prototype-own-methods';",
      'export default function PrototypeOwnMethods({projectId, first}: {projectId: string; first: string}) {',
      '  const [selected, setSelected] = useReactiveState(first);',
      '  return <section><button onClick={() => setSelected(first)}>reset</button><TodoCommands projectId={projectId} id={label(selected)} /></section>;',
      '}',
    ].join('\n'),
  });
}
