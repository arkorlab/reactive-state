import { describe, expect, it } from 'vitest';

import { application, type Application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A derived constructor that gives the replacement `super()` returned a prototype may reach the public methods of its class. */
describe('retained derived constructors that write the prototype of the receiver', () => {
  const { apps, compile } = compilerApplications();
  const retained = 'keeps between calls';

  it.each([
    {
      name: 'Object.setPrototypeOf restores the public prototype of the class',
      child: 'constructor() { super(); Object.setPrototypeOf(this, Child.prototype); }',
      changes: true,
    },
    {
      name: 'Reflect.setPrototypeOf restores the public prototype of the class',
      child: 'constructor() { super(); Reflect.setPrototypeOf(this, Child.prototype); }',
      changes: true,
    },
    {
      name: 'a __proto__ assignment restores the public prototype of the class',
      child: 'constructor() { super(); (this as any).__proto__ = Child.prototype; }',
      changes: true,
    },
    {
      name: 'a __proto__ assignment by a text key restores the public prototype',
      child: "constructor() { super(); (this as any)['__proto__'] = Child.prototype; }",
      changes: true,
    },
    {
      name: 'new.target.prototype restores the public prototype of the class',
      child: 'constructor() { super(); Object.setPrototypeOf(this, new.target.prototype); }',
      changes: true,
    },
    {
      name: 'a lexical alias of this is given the prototype',
      child:
        'constructor() { super(); const self = this; Object.setPrototypeOf(self, Child.prototype); }',
      changes: true,
    },
    {
      name: 'an arrow of the constructor gives the prototype later',
      child:
        'constructor() { super(); const restore = () => Object.setPrototypeOf(this, Child.prototype); restore(); }',
      changes: true,
    },
    {
      name: 'a pure public method is refused as well, because the methods stay unknown',
      child: 'constructor() { super(); Object.setPrototypeOf(this, Child.prototype); }',
      call: 'counter.peek()',
      changes: true,
    },
    {
      name: 'a constructor without a prototype write leaves the public writer out of reach',
      child: 'constructor() { super(); }',
      changes: false,
    },
    {
      name: 'a prototype given to another object leaves the public writer out of reach',
      child: 'constructor() { super(); Object.setPrototypeOf({}, Child.prototype); }',
      changes: false,
    },
    {
      name: 'a prototype given to a member of the receiver leaves the public writer out of reach',
      child:
        'peer = {}; constructor() { super(); Object.setPrototypeOf(this.peer, Child.prototype); }',
      changes: false,
    },
    {
      name: 'a function with a receiver of its own gives this no prototype',
      child:
        'constructor() { super(); const describe = function (this: object) { return Object.getPrototypeOf(this); }; describe.call({}); }',
      changes: false,
    },
  ])('$name', async ({ child, changes, call = 'counter.record(value)' }) => {
    const app = await fixture(
      `class Base { constructor() { return { last: '', get() { return 1; } }; } } class Child extends Base { last = ''; ${child} record(value: string) { this.last = value; } peek() { return this.last; } } const counter = new Child(); export function label(value: string) { ${call}; return value; }`,
    );
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
      changes ? [true] : [],
    );
  });

  it('refuses a descendant of the class that writes the prototype', async () => {
    const app = await fixture(
      "class Base { constructor() { return { last: '' }; } } class Middle extends Base { last = ''; constructor() { super(); Object.setPrototypeOf(this, Middle.prototype); } record(value: string) { this.last = value; } } class Child extends Middle {} const counter = new Child(); export function label(value: string) { counter.record(value); return value; }",
    );
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual([
      true,
    ]);
  });
});

async function fixture(source: string): Promise<Application> {
  return application({
    'domain/prototype-writes.ts': source,
    'components/prototype-writes.reactive.tsx': [
      "import { useReactiveState } from 'framework/react';",
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import { label } from '@/domain/prototype-writes';",
      'export default function PrototypeWrites({projectId, first}: {projectId: string; first: string}) {',
      '  const [selected, setSelected] = useReactiveState(first);',
      '  return <section><button onClick={() => setSelected(first)}>reset</button><TodoCommands projectId={projectId} id={label(selected)} /></section>;',
      '}',
    ].join('\n'),
  });
}
