import { describe, expect, it } from 'vitest';

import { application, type Application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A call that is handed the receiver of a derived constructor may install a method on it that the code does not show. */
describe('retained derived constructors that hand a replacement to a call', () => {
  const { apps, compile } = compilerApplications();
  const retained = 'keeps between calls';
  const base =
    'class Base { constructor() { return { n: 0, get() { return 1; } }; } } class Child extends Base { n = 0; record(value: string) { this.n = value.length; } ';
  const helper =
    'function install(target: object) { Object.assign(target, { record: Child.prototype.record }); } function restore(target: object, prototype: object) { Object.setPrototypeOf(target, prototype); } ';

  it.each([
    {
      name: 'Object.assign installing a public method',
      child: 'constructor() { super(); Object.assign(this, { record: Child.prototype.record }); }',
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'Object.defineProperty installing a public method',
      child:
        "constructor() { super(); Object.defineProperty(this, 'record', { value: Child.prototype.record }); }",
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'Object.defineProperties installing a public method',
      child:
        'constructor() { super(); Object.defineProperties(this, { record: { value: Child.prototype.record } }); }',
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'Reflect.set installing a public method',
      child: "constructor() { super(); Reflect.set(this, 'record', Child.prototype.record); }",
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'Reflect.defineProperty installing a public method',
      child:
        "constructor() { super(); Reflect.defineProperty(this, 'record', { value: Child.prototype.record }); }",
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'Object.assign through a lexical alias of this',
      child:
        'constructor() { super(); const self = this; Object.assign(self, { record: Child.prototype.record }); }',
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'Object.assign inside an arrow of the constructor',
      child:
        'constructor() { super(); [1].forEach(() => Object.assign(this, { record: Child.prototype.record })); }',
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'a helper the receiver is handed to',
      child: 'constructor() { super(); install(this); }',
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'a helper that gives the receiver its prototype',
      child: 'constructor() { super(); restore(this, Child.prototype); }',
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'a construction the receiver is handed to',
      child: 'constructor() { super(); new Installer(this); }',
      call: 'counter.record(value)',
      changes: true,
    },
    {
      name: 'Object.assign, which may also replace a method the replacement owns',
      child: 'constructor() { super(); Object.assign(this, { record: Child.prototype.record }); }',
      call: 'counter.get()',
      changes: true,
    },
    {
      name: 'no call that is handed the receiver',
      child: 'constructor() { super(); }',
      call: 'counter.get()',
      changes: false,
    },
    {
      name: 'a field the constructor sets and a call that logs',
      child: "constructor() { super(); this.label = 'audit'; console.log('built'); }",
      call: 'counter.get()',
      changes: false,
    },
    {
      name: 'Object.assign onto another object',
      child:
        'constructor() { super(); const other = {}; Object.assign(other, { record: Child.prototype.record }); }',
      call: 'counter.get()',
      changes: false,
    },
    {
      name: 'a prototype given to the receiver, which installs no method',
      child: 'constructor() { super(); Object.setPrototypeOf(this, Child.prototype); }',
      call: 'counter.get()',
      changes: false,
    },
  ])('$name', async ({ child, call, changes }) => {
    const app = await fixture(
      `${helper}class Installer { constructor(target: object) { install(target); } } ${base}${child} } const counter = new Child(); export function label(value: string) { ${call}; return value; }`,
    );
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
      changes ? [true] : [],
    );
  });
});

async function fixture(source: string): Promise<Application> {
  return application({
    'domain/receiver-installs.ts': source,
    'components/receiver-installs.reactive.tsx': [
      "import { useReactiveState } from 'framework/react';",
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import { label } from '@/domain/receiver-installs';",
      'export default function ReceiverInstalls({projectId, first}: {projectId: string; first: string}) {',
      '  const [selected, setSelected] = useReactiveState(first);',
      '  return <section><button onClick={() => setSelected(first)}>reset</button><TodoCommands projectId={projectId} id={label(selected)} /></section>;',
      '}',
    ].join('\n'),
  });
}
