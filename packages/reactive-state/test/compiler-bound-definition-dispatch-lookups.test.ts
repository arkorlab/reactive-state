import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changedReferences } from '../src/compiler/cross-targets.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

interface Row {
  readonly name: string;
  readonly setup: string;
  readonly method: string;
  readonly changed: boolean;
}

/** A callee chosen among alternatives is read as one whose implementation the walk cannot see. */
describe('installed methods whose callee is chosen among names one pattern gives', () => {
  it.each<Row>([
    {
      name: 'a callee chosen between two names of one object pattern, one of them unknown',
      setup:
        'const key = "x"; const { quiet, loud } = { quiet(fn) { return 1; }, loud: external.fn };',
      method: 'function () { (flag ? quiet : loud)(() => this[key]()); }',
      changed: true,
    },
    {
      name: 'a named callee chosen between two names of one object pattern',
      setup:
        'const key = "x"; const { quiet, loud } = { quiet(fn) { return 1; }, loud: external.fn }; const selected = flag ? quiet : loud;',
      method: 'function () { selected(() => this[key]()); }',
      changed: true,
    },
    {
      name: 'a callee chosen between two names of one array pattern',
      setup: 'const key = "x"; const [quiet, loud] = [(fn) => 1, external.fn];',
      method: 'function () { (flag ? quiet : loud)(() => this[key]()); }',
      changed: true,
    },
    {
      name: 'a name of an object pattern given another name of it later',
      setup:
        'const key = "x"; const { quiet, loud } = { quiet(fn) { return 1; }, loud: external.fn }; let selected = quiet; selected = loud;',
      method: 'function () { selected(() => this[key]()); }',
      changed: true,
    },
    {
      name: 'a name of an object pattern that is the only callee, ignoring a callback',
      setup: 'const key = "x"; const { quiet } = { quiet(fn) { return 1; } };',
      method: 'function () { quiet(() => this[key]()); }',
      changed: false,
    },
  ])('$name', ({ setup, method, changed }) => {
    expect(installedChange(setup, method)).toBe(changed);
  });
});

/** What a local factory answers is read where its caller or a later write may have changed it. */
describe('installed methods that call a method of what a local factory answers', () => {
  it.each<Row>([
    {
      name: 'a factory answering its defaulted parameter, given an object whose method calls the callback',
      setup:
        'const key = "x"; function quietRun(o, fn) { return 1; } const loud = { run(o, fn) { fn(o); } }; function make(reader = { run: quietRun }) { return reader; }',
      method: 'function () { make(loud).run(this, () => this[key]()); }',
      changed: true,
    },
    {
      name: 'an arrow factory answering its defaulted parameter, given an object',
      setup:
        'const key = "x"; function quietRun(o, fn) { return 1; } const loud = { run(o, fn) { fn(o); } }; const make = (reader = { run: quietRun }) => reader;',
      method: 'function () { make(loud).run(this, () => this[key]()); }',
      changed: true,
    },
    {
      name: 'a factory answering its defaulted parameter, called without an argument',
      setup:
        'const key = "x"; function quietRun(o, fn) { return 1; } function make(reader = { run: quietRun }) { return reader; }',
      method: 'function () { make().run(this, () => this[key]()); }',
      changed: false,
    },
    {
      name: 'a factory that replaces a method of the instance it answers',
      setup:
        'const key = "x"; class Reader { run(o, fn) { return 1; } } function make() { const reader = new Reader(); reader.run = (o, fn) => fn(o); return reader; }',
      method: 'function () { make().run(this, () => this[key]()); }',
      changed: true,
    },
    {
      name: 'a factory that replaces a method of the object it answers',
      setup:
        'const key = "x"; function make() { const reader = { run(o, fn) { return 1; } }; reader.run = (o, fn) => fn(o); return reader; }',
      method: 'function () { make().run(this, () => this[key]()); }',
      changed: true,
    },
    {
      name: 'a factory that writes another member of the instance it answers',
      setup:
        'const key = "x"; class Reader { run(o, fn) { return 1; } } function make() { const reader = new Reader(); reader.label = "a"; return reader; }',
      method: 'function () { make().run(this, () => this[key]()); }',
      changed: false,
    },
  ])('$name', ({ setup, method, changed }) => {
    expect(installedChange(setup, method)).toBe(changed);
  });
});

function patternMethod(head: string, declaration: string): string {
  return `function () { const owner = this; ${head} ${declaration} }`;
}

/** A pattern of a declaration reads the getters of the keys it takes a value apart by. */
describe('installed methods whose patterns meet getters of the same name', () => {
  const loud = 'const helper = { get value() { owner[key](); } };';

  it.each<Row>([
    {
      name: 'a getter an object pattern reads by its name',
      setup: 'const key = "x";',
      method: patternMethod(loud, 'const { value } = helper;'),
      changed: true,
    },
    {
      name: 'a getter an object pattern reads under another local name',
      setup: 'const key = "x";',
      method: patternMethod(loud, 'const { value: copy } = helper;'),
      changed: true,
    },
    {
      name: 'a getter an object pattern reads by a computed text key',
      setup: 'const key = "x";',
      method: patternMethod(loud, 'const { ["value"]: copy } = helper;'),
      changed: true,
    },
    {
      name: 'a getter an object pattern copies with a rest element',
      setup: 'const key = "x";',
      method: patternMethod(loud, 'const { ...copy } = helper;'),
      changed: true,
    },
    {
      name: 'a getter of a class an object pattern reads off an instance',
      setup: 'const key = "x"; class Box { get value() { return this.owner[key](); } }',
      method: patternMethod('', 'const box = new Box(); box.owner = owner; const { value } = box;'),
      changed: true,
    },
    {
      name: 'a getter a parameter pattern reads of an argument',
      setup: 'const key = "x";',
      method: patternMethod(loud, '(({ value }) => value)(helper);'),
      changed: true,
    },
    {
      name: 'a getter of another name than the key a pattern reads',
      setup: 'const key = "x";',
      method: patternMethod(
        'const helper = { get other() { owner[key](); } };',
        'const { value } = helper;',
      ),
      changed: false,
    },
    {
      name: 'a quiet getter an object pattern reads',
      setup: 'const key = "x";',
      method: patternMethod(
        'const helper = { get value() { return 1; } };',
        'const { value } = helper;',
      ),
      changed: false,
    },
    {
      name: 'a pattern over an object with no getter',
      setup: 'const key = "x";',
      method: patternMethod('const helper = { value: 1 };', 'const { value } = helper;'),
      changed: false,
    },
  ])('$name', ({ setup, method: installed, changed }) => {
    expect(installedChange(setup, installed)).toBe(changed);
  });
});

/** A call of a name kept for the method of an instance runs that method, as a call of the member does. */
describe('installed methods that call a method kept under a name', () => {
  it.each<Row>([
    {
      name: 'a method of an instance made where the name is declared',
      setup: 'const key = "x"; class Reader { run(o) { o[key](); } } const run = new Reader().run;',
      method: 'function () { run(this); }',
      changed: true,
    },
    {
      name: 'a method of an instance kept under another name',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } const reader = new Reader(); const run = reader.run;',
      method: 'function () { run(this); }',
      changed: true,
    },
    {
      name: 'a method of an object kept under a name',
      setup: 'const key = "x"; const reader = { run(o) { o[key](); } }; const run = reader.run;',
      method: 'function () { run(this); }',
      changed: true,
    },
    {
      name: 'a quiet method of an instance kept under a name',
      setup: 'const key = "x"; class Reader { run(o) { return 1; } } const run = new Reader().run;',
      method: 'function () { run(this); }',
      changed: false,
    },
  ])('$name', ({ setup, method, changed }) => {
    expect(installedChange(setup, method)).toBe(changed);
  });
});

/** A read runs a getter and an assignment a setter, so an access reaches the accessors it uses. */
describe('installed methods whose accesses meet accessors of the same name', () => {
  const setter =
    'const key = "x"; const box = { value: 1 }; const other = { set value(v) { this.owner[key](); } };';
  const getter =
    'const key = "x"; const box = { value: 1 }; const other = { get value() { return this.owner[key](); } };';

  it.each<Row>([
    {
      name: 'a property read of a name that a setter of the file declares',
      setup: setter,
      method: 'function () { return box.value; }',
      changed: false,
    },
    {
      name: 'a property read in an array literal and a call argument, beside a setter',
      setup: setter,
      method: 'function () { return [box.value, String(box.value), (box.value)]; }',
      changed: false,
    },
    {
      name: 'a plain assignment to a name that a getter of the file declares',
      setup: getter,
      method: 'function () { box.value = 2; }',
      changed: false,
    },
    {
      name: 'a property read of a name that a getter of the file declares',
      setup: getter,
      method: 'function () { return box.value; }',
      changed: true,
    },
    {
      name: 'a plain assignment to a name that a setter of the file declares',
      setup: setter,
      method: 'function () { box.value = 2; }',
      changed: true,
    },
    {
      name: 'a compound assignment beside a getter that dispatches by a computed key',
      setup: getter,
      method: 'function () { box.value += 1; }',
      changed: true,
    },
    {
      name: 'a logical assignment beside a getter that dispatches by a computed key',
      setup: getter,
      method: 'function () { box.value ||= 1; }',
      changed: true,
    },
    {
      name: 'an increment beside a getter that dispatches by a computed key',
      setup: getter,
      method: 'function () { box.value++; }',
      changed: true,
    },
    {
      name: 'a destructuring assignment target beside a setter that dispatches by a computed key',
      setup: setter,
      method: 'function () { [box.value] = [1]; }',
      changed: true,
    },
    {
      name: 'a loop head target beside a setter that dispatches by a computed key',
      setup: setter,
      method: 'function () { for (box.value of [1]) {} }',
      changed: true,
    },
  ])('$name', ({ setup, method, changed }) => {
    expect(installedChange(setup, method)).toBe(changed);
  });
});

/** A helper bound ahead of its call keeps the callbacks bound to it, which the call then runs. */
describe('installed methods that call a helper with arguments bound ahead', () => {
  const inspect =
    'const key = "x"; function inspect(o) { o[key](); } function use(fn, o) { fn(o); }';

  it.each<Row>([
    {
      name: 'a helper bound ahead with a callback that dispatches by a computed key',
      setup: `${inspect} const invoke = use.bind(null, inspect);`,
      method: 'function () { invoke(this); }',
      changed: true,
    },
    {
      name: 'a helper bound and called in one expression, with such a callback',
      setup: inspect,
      method: 'function () { use.bind(null, inspect)(this); }',
      changed: true,
    },
    {
      name: 'a helper bound ahead with an arrow callback that dispatches by a computed key',
      setup:
        'const key = "x"; function use(fn, o) { fn(o); } const invoke = use.bind(null, (o) => o[key]());',
      method: 'function () { invoke(this); }',
      changed: true,
    },
    {
      name: 'a helper bound ahead with a quiet callback',
      setup:
        'function inspect(o) { return o.fixed; } function use(fn, o) { fn(o); } const invoke = use.bind(null, inspect);',
      method: 'function () { invoke(this); }',
      changed: false,
    },
    {
      name: 'a helper bound ahead with a receiver only',
      setup: 'const key = "x"; function use(o) { return o.fixed; } const invoke = use.bind(null);',
      method: 'function () { invoke(this); }',
      changed: false,
    },
  ])('$name', ({ setup, method, changed }) => {
    expect(installedChange(setup, method)).toBe(changed);
  });
});

/** An arrow field handed on keeps the instance it was made in as its `this`, not its caller's. */
describe('installed methods that hand an arrow field of an instance to a helper', () => {
  const reader =
    'const key = "x"; class Reader { run = (o) => this.inspect(o); inspect(o) { o[key](); } } function use(fn, o) { fn(o); }';

  it.each<Row>([
    {
      name: 'an arrow field of a fresh instance that delegates to a method through this',
      setup: reader,
      method: 'function () { use(new Reader().run, this); }',
      changed: true,
    },
    {
      name: 'an arrow field of a constant instance that delegates to a method through this',
      setup: `${reader} const reader = new Reader();`,
      method: 'function () { use(reader.run, this); }',
      changed: true,
    },
    {
      name: 'an arrow field that delegates to a quiet method through this',
      setup:
        'class Reader { run = (o) => this.inspect(o); inspect(o) { return o.fixed; } other(o) { o[name](); } } function use(fn, o) { fn(o); }',
      method: 'function () { use(new Reader().run, this); }',
      changed: false,
    },
    {
      name: 'a method that is taken off its instance and delegates through this',
      setup:
        'const key = "x"; class Reader { run(o) { return this.inspect(o); } inspect(o) { o[key](); } } function use(fn, o) { fn(o); }',
      method: 'function () { use(new Reader().run, this); }',
      changed: false,
    },
    {
      name: 'an arrow field that dispatches by a computed key itself',
      setup:
        'const key = "x"; class Reader { run = (o) => { o[key](); }; } function use(fn, o) { fn(o); }',
      method: 'function () { use(new Reader().run, this); }',
      changed: true,
    },
  ])('$name', ({ setup, method, changed }) => {
    expect(installedChange(setup, method)).toBe(changed);
  });
});

/** A constructor may answer another object than its instance, whose methods then are the ones called. */
describe('installed methods that call a method of a constructed instance', () => {
  it.each<Row>([
    {
      name: 'a constructor that conditionally answers an object with a method of its own',
      setup:
        'const key = "x"; class Reader { constructor(active) { if (active) return { run(o) { o[key](); } }; } run(o) { return o.fixed; } }',
      method: 'function () { new Reader(true).run(this); }',
      changed: true,
    },
    {
      name: 'a constructor that answers an object the module keeps',
      setup:
        'const key = "x"; const cache = { run(o) { o[key](); } }; class Reader { constructor() { return cache; } run(o) { return o.fixed; } }',
      method: 'function () { new Reader().run(this); }',
      changed: true,
    },
    {
      name: 'a base constructor that conditionally answers an object with a method of its own',
      setup:
        'const key = "x"; class Base { constructor(active) { if (active) return { run(o) { o[key](); } }; } } class Reader extends Base { run(o) { return o.fixed; } }',
      method: 'function () { new Reader(true).run(this); }',
      changed: true,
    },
    {
      name: 'a constructor whose one unconditional answer is a quiet object',
      setup:
        'const key = "x"; class Reader { constructor() { return { run(o) { return o.fixed; } }; } run(o) { o[key](); } }',
      method: 'function () { new Reader().run(this); }',
      changed: false,
    },
    {
      name: 'a constructor whose one unconditional answer is an object with a loud method',
      setup:
        'const key = "x"; class Reader { constructor() { return { run(o) { o[key](); } }; } run(o) { return o.fixed; } }',
      method: 'function () { new Reader().run(this); }',
      changed: true,
    },
    {
      name: 'a constructor that answers its own instance or nothing',
      setup:
        'class Reader { constructor(active) { if (active) return; return this; } run(o) { return o.fixed; } other(o) { o[name](); } }',
      method: 'function () { new Reader(true).run(this); }',
      changed: false,
    },
    {
      name: 'a class whose constructor answers nothing, with a loud method elsewhere',
      setup:
        'class Reader { constructor(active) { this.active = active; } run(o) { return o.fixed; } other(o) { o[name](); } }',
      method: 'function () { new Reader(true).run(this); }',
      changed: false,
    },
  ])('$name', ({ setup, method, changed }) => {
    expect(installedChange(setup, method)).toBe(changed);
  });
});

/** Whether installing `method` on a fresh array through a bound native definition changes it. */
function installedChange(setup: string, method: string): boolean {
  using api = openTypeScript();
  using module = parseModule(
    api,
    'installed.ts',
    [
      setup,
      'const receiver = []; const define = Object.defineProperty.bind(Object);',
      `define(receiver, "edit", { value: ${method} });`,
    ].join('\n'),
  );
  const last = module.sourceFile.statements.at(-1);
  assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
  const call = last.expression;
  const receiver = call.arguments[0];
  assert(receiver !== undefined);
  return changedReferences(call, receiver).includes(receiver);
}
