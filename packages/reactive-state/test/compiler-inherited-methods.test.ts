import {
  isCallExpression,
  isClassDeclaration,
  isExpressionStatement,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { methodsWithBases } from '../src/compiler/cross-inheritance.ts';
import { methodsAt } from '../src/compiler/cross-methods.ts';
import { madeMethods, methodsOf, writesThis } from '../src/compiler/held-methods.ts';
import { methodWritePaths } from '../src/compiler/method-write-paths.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { writtenBy } from '../src/compiler/written.ts';
import { application, type Application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Retained instances and constructors keep the methods their source-written bases provide. */
describe('shared retained inherited methods', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base {} const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Middle extends Base {} class Child extends Middle {} const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { read() { return this.bump(); } } const counter = new Child(); export function label(value: string) { return value + counter.read(); }',
    'class Base { n = 0; bump() { return ++this.n; } } const Parent = Base; class Child extends Parent {} const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base {} const Factory = Child; const counter = new Factory(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump = () => ++this.n; } class Child extends Base { bump() { return 0; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { static n = 0; static bump() { return ++this.n; } } class Child extends Base {} export function label(value: string) { return value + Child.bump(); }',
    'class Base { n = 0; #bump() { return ++this.n; } read() { return this.#bump(); } } class Child extends Base { #bump() { return 0; } } const counter = new Child(); export function label(value: string) { return value + counter.read(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { declare bump: () => number; } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base {} const counter = new Child(); const alias = counter; export function label(value: string) { return value + alias.bump(); }',
    'class Base { n = 0; *bump() { yield ++this.n; } } class Child extends Base {} const counter = new Child(); export function label(value: string) { counter.bump().next(); return value + counter.n; }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { constructor() { super(); return {n: 0, bump() { return ++this.n; }} as Child; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { constructor() { super(); return {n: 0, get bump() { return () => ++this.n; }} as Child; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { constructor() { super(); return {n: 0, bump: () => ++this.n} as Child; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; *bump(value = ++this.n) { yield value; } } class Child extends Base {} const counter = new Child(); export function label(value: string) { counter.bump(); return value + counter.n; }',
  ])('refuses a source-proven inherited retained write: %s', async (source) => {
    const app = await fixture(source);
    apps.push(app);

    expect(compile(app).refusals.map((refusal) => refusal.reason)).toStrictEqual([
      expect.stringContaining('keeps between calls'),
    ]);
  });

  // The class's own methods are read for a retained instance, and a later member of a name takes
  // the earlier one's place only where both are methods or fields. An accessor over the base's
  // method, a base field over the derived method and a constructor that returns another object
  // are shadows that reading does not follow: none runs a write, and each is refused.
  it.each([
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { get bump() { return () => 0; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump = () => 0; } class Child extends Base { bump() { return ++this.n; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { constructor() { super(); return {n: 0, bump() { return 0; }} as Child; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
  ])(
    'refuses a retained instance whose shadow the class reading does not follow: %s',
    async (source) => {
      const app = await fixture(source);
      apps.push(app);

      expect(compile(app).refusals.map((refusal) => refusal.reason)).toStrictEqual([
        expect.stringContaining('keeps between calls'),
      ]);
    },
  );

  it.each([
    'class Base { n = 0; read() { return this.n; } } class Child extends Base {} const counter = new Child(); export function label(value: string) { return value + counter.read(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { bump() { return 0; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { bump = () => 0; } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { static n = 0; static bump() { return ++this.n; } } class Child extends Base { bump() { return 0; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { static bump() { return 0; } } export function label(value: string) { return value + Child.bump(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base {} export function label(value: string) { return value + new Child().bump(); }',
    'class Base { read() { return 0; } } const Parent = Base; class Child extends Parent {} const counter = new Child(); export function label(value: string) { return value + counter.read(); }',
    'class Base { #read() { return 0; } read() { return this.#read(); } } class Child extends Base { n = 0; #read() { return ++this.n; } } const counter = new Child(); export function label(value: string) { return value + counter.read(); }',
    'class Base { n = 0; bump() { return ++this.n; } } class Child extends Base { ["bump"]() { return 0; } } const counter = new Child(); export function label(value: string) { return value + counter.bump(); }',
    'class Base { read() { return 0; } } class Child extends Base {} const counter = new Child(); const alias = counter; export function label(value: string) { return value + alias.read(); }',
    'class Base { n = 0; *bump() { yield ++this.n; } } class Child extends Base {} const counter = new Child(); export function label(value: string) { counter.bump(); return value + counter.n; }',
  ])('keeps pure inheritance, surviving own shadows and fresh receivers: %s', async (source) => {
    const app = await fixture(source);
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});

describe('retained method selection and explicit receivers', () => {
  const { apps, compile } = compilerApplications();
  const retained = 'keeps between calls';

  it.each([
    {
      name: 'borrowed scratch receives a retained child before a nested write',
      members:
        'static retained = {n: 0}; bump() { this.target = Counter.retained; return ++this.target.n; } read() { return this.bump.call({target: null}); }',
      changes: true,
    },
    {
      name: 'writing only a fresh scratch slot still stays local',
      members:
        'static retained = {n: 0}; bump() { this.target = Counter.retained; return this.target.n; } read() { return this.bump.call({target: null}); }',
      changes: false,
    },
    {
      name: 'fresh scratch receiver',
      members: 'n = 0; bump() { return ++this.n; } read() { return this.bump.call({ n: 0 }); }',
      changes: false,
    },
    {
      name: 'fresh bound scratch receiver',
      members: 'n = 0; bump() { return ++this.n; } read() { return this.bump.bind({ n: 0 })(); }',
      changes: false,
    },
    {
      name: 'method-local scratch alias',
      members:
        'n = 0; bump() { return ++this.n; } read() { const scratch = { n: 0 }; return this.bump.call(scratch); }',
      changes: false,
    },
    {
      name: 'scratch containing a retained child',
      members:
        'child = { n: 0 }; bump() { return ++this.child.n; } read() { return this.bump.call({ child: this.child }); }',
      changes: true,
    },
    {
      name: 'applied fresh scratch',
      members:
        'n = 0; bump() { return ++this.n; } read() { return Reflect.apply(this.bump, { n: 0 }, []); }',
      changes: false,
    },
    {
      name: 'lexical arrow ignores borrowed scratch',
      members: 'n = 0; bump = () => ++this.n; read() { return this.bump.call({ n: 0 }); }',
      changes: true,
    },
    {
      name: 'static scratch persists across calls',
      members:
        'static scratch = {n: 0}; n = 0; bump() { return ++this.n; } read() { return this.bump.call(Counter.scratch); }',
      changes: true,
    },
    {
      name: 'original borrowed receiver',
      members: 'n = 0; bump() { return ++this.n; } read() { return this.bump.call(this); }',
      changes: true,
    },
    {
      name: 'borrowed retained member',
      members:
        'n = 0; child = { n: 0 }; bump() { return ++this.n; } read() { return this.bump.call(this.child); }',
      changes: true,
    },
    {
      name: 'pure numeric method',
      members: '0() { return 1; } read() { return this[0](); }',
      changes: false,
    },
    {
      name: 'writing numeric method',
      members: 'n = 0; [0]() { return ++this.n; } read() { return this[0](); }',
      changes: true,
    },
  ])('$name in a retained helper', async ({ members, changes }) => {
    const app = await fixture(
      `class Counter { ${members} } const counter = new Counter(); export function label(value: string) { return value + counter.read(); }`,
    );
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
      changes ? [true] : [],
    );
  });

  it.each([
    {
      name: 'a derived field keeps a pure lexical super method',
      base: 'format() { return 1; } constructor() { return {format() { return ++this.n; }}; }',
      child: 'read = () => super.format();',
      changes: false,
    },
    {
      name: 'a lexical super method can write the returned receiver',
      base: 'format() { return ++this.n; } constructor() { return {format() { return 1; }}; }',
      child: 'n = 0; read = () => super.format();',
      changes: true,
    },
    {
      name: 'a conditional derived return can supply a different writer',
      base: 'constructor() { return {read() { return 1; }}; }',
      child:
        'constructor(flag = true) { if (flag) return {n: 0, read() { return ++this.n; }}; super(); }',
      changes: true,
    },
    {
      name: 'a conditional bare return keeps the superclass replacement',
      base: 'constructor() { return {read() { return 1; }}; }',
      child:
        'constructor(flag = true) { super(); if (flag) return; } n = 0; read() { return ++this.n; }',
      changes: false,
    },
    {
      name: 'a private descendant method writes the replacement',
      base: 'constructor() { return {}; }',
      child: 'n = 0; #bump() { return ++this.n; } read = () => this.#bump();',
      changes: true,
    },
    {
      name: 'a pure private descendant method reads the replacement',
      base: 'constructor() { return {}; }',
      child: 'n = 0; #bump() { return this.n; } read = () => this.#bump();',
      changes: false,
    },
    {
      name: 'base construction returns a writer',
      base: 'constructor() { return { n: 0, read() { return ++this.n; } }; }',
      child: 'read() { return 1; }',
      changes: true,
    },
    {
      name: 'base construction returns a reader',
      base: 'constructor() { return { read() { return 1; } }; }',
      child: 'n = 0; read() { return ++this.n; }',
      changes: false,
    },
    {
      name: 'derived field replaces the inherited returned method',
      base: 'constructor() { return { n: 0, read() { return ++this.n; } }; }',
      child: 'read = () => 1;',
      changes: false,
    },
    {
      name: 'derived field installs a writer on the replacement',
      base: 'constructor() { return { read() { return 1; } }; }',
      child: 'n = 0; read = () => ++this.n;',
      changes: true,
    },
    {
      name: 'derived constructor returns its own replacement',
      base: 'constructor() { return { n: 0, read() { return ++this.n; } }; }',
      child: 'constructor() { super(); return { read() { return 1; } }; }',
      changes: false,
    },
  ])('$name', async ({ base, child, changes }) => {
    const app = await fixture(
      `class Base { ${base} } class Middle extends Base {} class Child extends Middle { ${child} } const counter = new Child(); export function label(value: string) { return value + counter.read(); }`,
    );
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
      changes ? [true] : [],
    );
  });

  it.each([
    { own: 'read() { return 1; }', setup: '', expected: false },
    { own: 'other() { return 1; }', setup: '', expected: true },
    { own: 'read() { return 1; }', setup: 'delete counter.read;', expected: true },
    {
      own: 'read() { return 1; }',
      setup: "Reflect.deleteProperty(counter, 'read');",
      expected: true,
    },
    { own: 'read() { return 1; }', setup: 'expose(counter);', expected: true },
    {
      own: 'other() { return 1; }',
      setup: 'if (flag) counter.read = function () {};',
      expected: true,
    },
    { own: 'other() { return 1; }', setup: 'counter.read = function () {};', expected: false },
    {
      own: 'other() { return 1; }',
      setup: "Object.defineProperty(counter, 'read', { value: function () {} });",
      expected: false,
    },
  ])(
    'selects the own property before the installed prototype in $own, $setup',
    ({ own, setup, expected }) => {
      using api = openTypeScript();
      const source = `const counter = { n: 0, ${own} }; Object.setPrototypeOf(counter, { read() { return ++this.n; } }); ${setup} counter.read();`;
      using parsed = parseModule(api, 'own.ts', source);
      const statement = parsed.sourceFile.statements.at(-1);
      assert(
        statement && isExpressionStatement(statement) && isCallExpression(statement.expression),
      );
      const call = statement.expression;
      assert(isPropertyAccessExpression(call.expression));
      const methods = methodsAt(call.expression.expression, [], {
        classes: () => [],
        bases: () => [],
      });

      expect(writesThis(methods, 'read', writtenBy, { call, seen: new Set() })).toBe(expected);
    },
  );

  it.each([
    { access: 'this.#prefix', getter: "return 'a';", changed: false },
    { access: 'this.#prefix()', getter: 'return () => ++this.n;', changed: true },
    { access: 'this.#prefix', getter: 'return ++this.n;', changed: true },
    { access: '++this.n', getter: "return 'a';", changed: true },
  ])(
    'tracks private access separately from computed public dispatch with $access',
    async ({ access, getter, changed }) => {
      const app = await fixture(
        `class Base { constructor() { return {}; } } class Child extends Base { n=0; get #prefix() { ${getter} } a = () => ${access}; b = () => 'b'; read = (key:'a'|'b') => this[key](); } const counter = new Child(); export function label(key:'a'|'b') { return String(counter.read(key)); }`,
      );
      apps.push(app);

      expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
        changed ? [true] : [],
      );
    },
  );

  it.each([
    { access: 'this.peer!.#next', getter: 'return this.#peek();', changed: false },
    { access: 'this.peer!.#next', getter: 'return this.#bump();', changed: true },
    { access: 'this.peer!.#next', getter: 'return this.publicRead();', changed: true },
    { access: 'this.peer!.#next', getter: 'return ++this.n;', changed: true },
    { access: 'this.peer!.#next', getter: 'return this.n;', changed: false },
    { access: 'this.#next !== undefined', getter: 'return () => ++this.n;', changed: false },
    { access: 'Boolean(this.#next)', getter: 'return () => ++this.n;', changed: false },
    { access: 'this.#next()', getter: 'return () => ++this.n;', changed: true },
    { access: 'use(this.#next)', getter: 'return () => ++this.n;', changed: true },
    { access: 'this.#next !== undefined', getter: 'return (() => ++this.n)();', changed: true },
  ])(
    'follows the effects of the selected private getter in $access with $getter',
    async ({ access, getter, changed }) => {
      const app = await fixture(
        `function use(fn:()=>number){return fn();} class Counter { n=0; peer?:Counter; #peek(){return this.n;} #bump(){return ++this.n;} publicRead(){return this.n;} constructor(root:boolean){if(root)this.peer=new Counter(false);} get #next() { ${getter} } a=()=>${access}; b=()=>1; read=(key:'a'|'b')=>this[key](); } const counter=new Counter(true); export function label(key:'a'|'b'){return String(counter.read(key));}`,
      );
      apps.push(app);

      expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual(
        changed ? [true] : [],
      );
    },
  );

  it('keeps unknown superclass dispatch on a replacement instance', async () => {
    const app = await fixture(
      'class Root { update() { return ++this.n; } } function getRoot() { return Root; } class Base extends getRoot() { constructor() { super(); return {n: 0}; } } class Child extends Base { read = () => super.update(); } const counter = new Child(); export function label(value:string) { return value + counter.read(); }',
    );
    apps.push(app);

    expect(compile(app).refusals.map(({ reason }) => reason.includes(retained))).toStrictEqual([
      true,
    ]);
  });

  it.each([
    { method: 'return 1;', changed: false },
    { method: 'return ++this.n;', changed: true },
  ])(
    'retains lexical super lookups on an installed prototype with $method',
    ({ method, changed }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'installed-super.ts',
        `class A { read() { ${method} } } class B extends A { read() { return super.read(); } } const counter = { own() {} }; Object.setPrototypeOf(counter,new B()); counter.read();`,
      );
      const statement = parsed.sourceFile.statements.at(-1);
      assert(
        statement && isExpressionStatement(statement) && isCallExpression(statement.expression),
      );
      const call = statement.expression;
      assert(isPropertyAccessExpression(call.expression));
      const methods = methodsAt(call.expression.expression, [], {
        bases: () => [],
        classes: () => [],
      });

      expect(writesThis(methods, 'read', writtenBy, { call, seen: new Set() })).toBe(changed);
    },
  );

  it('retains constructor-installed instance methods after inheritance alternatives exceed the budget', () => {
    using api = openTypeScript();
    const classes = Array.from(
      { length: 130 },
      (_, index) =>
        `class B${String(index)} { ${index === 129 ? 'constructor() { this.installed = function () { this.n++; }; }' : ''} }`,
    );
    using parsed = parseModule(
      api,
      'graph.ts',
      [...classes, 'class Child extends Imported { run() { this.installed(); } }'].join('\n'),
    );
    const declared = parsed.sourceFile.statements.filter(isClassDeclaration);
    const child = declared.at(-1);
    assert(child);
    const choices = methodsWithBases(
      (base) => [madeMethods(child, base)],
      () => declared.slice(0, -1),
    );
    const installed = choices.flatMap((methods) => [...methods.keys()]);

    expect(installed).toContain('installed');
  });

  it('projects writes from a private getter onto the peer that receives the read', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'peer.ts',
      'class Counter { peer?:Counter; totals={n:0}; get #next(){return ++this.totals.n;} run(){return this.peer!.#next;} } const c=new Counter(); c.run();',
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement && isExpressionStatement(statement) && isCallExpression(statement.expression));
    const call = statement.expression;
    assert(isPropertyAccessExpression(call.expression));
    const writes = methodWritePaths(methodsOf(call.expression.expression), 'run', call);

    expect(writes.map(({ path }) => path)).toContainEqual(['peer', 'totals']);
  });

  it('reports the explicit scratch receiver to detailed write-path consumers', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'scratch.ts',
      'const counter = { change() { this.n++; }, run() { this.change.call({ n: 0 }); } }; counter.run();',
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement && isExpressionStatement(statement) && isCallExpression(statement.expression));
    const call = statement.expression;
    assert(isPropertyAccessExpression(call.expression));
    const writes = methodWritePaths(methodsOf(call.expression.expression), 'run', call);

    expect(writes.map(({ receiver }) => receiver?.getText())).toContain('{ n: 0 }');
  });

  it('keeps an awaited member offset relative to its projected invocation receiver', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'projected.ts',
      'const counter = { async change() { (await this.pending).n++; }, run() { this.change.call(this.child); } }; counter.run();',
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement && isExpressionStatement(statement) && isCallExpression(statement.expression));
    const call = statement.expression;
    assert(isPropertyAccessExpression(call.expression));
    const writes = methodWritePaths(methodsOf(call.expression.expression), 'run', call);

    expect(writes.map(({ path, awaitedAt }) => ({ path, awaitedAt }))).toContainEqual({
      path: ['child', 'pending'],
      awaitedAt: [2],
    });
  });
});

/** A shared helper repeatedly used as the input of an authority-rendered child. */
async function fixture(source: string): Promise<Application> {
  return application({
    'domain/inherited-methods.ts': source,
    'components/inherited-methods.reactive.tsx': [
      "import { useReactiveState } from 'framework/react';",
      "import TodoCommands from '@/components/todo-commands.reactive';",
      "import { label } from '@/domain/inherited-methods';",
      'export default function InheritedMethods({projectId, first}: {projectId: string; first: string}) {',
      '  const [selected, setSelected] = useReactiveState(first);',
      '  return <section><button onClick={() => setSelected(first)}>reset</button><TodoCommands projectId={projectId} id={label(selected)} /></section>;',
      '}',
    ].join('\n'),
  });
}
