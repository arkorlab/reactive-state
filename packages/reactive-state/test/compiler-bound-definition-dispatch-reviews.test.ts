import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changedReferences } from '../src/compiler/cross-targets.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A fresh array's installed method is followed through the callables it reaches. */
describe('installed methods whose reachable callables are only partly shown', () => {
  it.each([
    {
      name: 'a constructor binding given another class later',
      setup:
        'const key = "x"; class Quiet { run(o) { return o.fixed; } } class Loud { run(o) { o[key](); } } let Reader = Quiet; Reader = Loud;',
      method: 'function () { new Reader().run(this); }',
      changed: true,
    },
    {
      name: 'a constructor binding that is never reassigned',
      setup: 'class Quiet { run(o) { return o.fixed; } } const Reader = Quiet;',
      method: 'function () { new Reader().run(this); }',
      changed: false,
    },
    {
      name: 'an instance method of a fresh construction handed on as a callback',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } function use(fn, o) { fn(o); }',
      method: 'function () { use(new Reader().run, this); }',
      changed: true,
    },
    {
      name: 'an instance method of a constant instance handed on as a callback',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } const reader = new Reader(); function use(fn, o) { fn(o); }',
      method: 'function () { use(reader.run, this); }',
      changed: true,
    },
    {
      name: 'a callback given to a local template tag as a substitution',
      setup:
        'const key = "x"; function inspect(o) { o[key](); } function use(strings, fn, o) { fn(o); }',
      method: `function () { use\`\${inspect}\${this}\`; }`,
      changed: true,
    },
    {
      name: 'a quiet callback given to a local template tag as a substitution',
      setup: 'function inspect(o) { return o.fixed; } function use(strings, fn, o) { fn(o); }',
      method: `function () { use\`\${inspect}\${this}\`; }`,
      changed: false,
    },
    {
      name: 'a template tag given only text and plain values',
      setup: 'function use(strings, value) { return strings[0] + value; }',
      method: `function () { use\`a\${1}b\`; }`,
      changed: false,
    },
    {
      name: 'a getter of a local object that dispatches by a computed key, read by the method',
      setup: 'const key = "x";',
      method:
        'function () { const owner = this; const helper = { get value() { return owner[key](); } }; return helper.value; }',
      changed: true,
    },
    {
      name: 'a getter of a constructed instance that dispatches by a computed key, read by the method',
      setup:
        'const key = "x"; class Holder { constructor(public owner: any) {} get value() { return this.owner[key](); } }',
      method: 'function () { return new Holder(this).value; }',
      changed: true,
    },
    {
      name: 'a getter that dispatches by a computed key, which the method never reads',
      setup:
        'const key = "x"; class Holder { get other() { return this.owner[key](); } } const box = { value: 1 };',
      method: 'function () { return box.value; }',
      changed: false,
    },
    {
      name: 'a getter of a local object that answers a constant, read by the method',
      setup: 'const helper = { get value() { return 1; } };',
      method: 'function () { return helper.value; }',
      changed: false,
    },
    {
      name: 'a literal method given another function by a later assignment',
      setup:
        'const key = "x"; const helpers = { inspect(o) { return o.fixed; } }; helpers.inspect = (o) => o[key]();',
      method: 'function () { helpers.inspect(this); }',
      changed: true,
    },
    {
      name: 'a literal method given a quiet function by a later assignment',
      setup:
        'const helpers = { inspect(o) { return o.fixed; } }; helpers.inspect = (o) => o.other;',
      method: 'function () { helpers.inspect(this); }',
      changed: false,
    },
    {
      name: 'a callee chosen between a local function that ignores the callback and an unknown one',
      setup: 'const key = "x"; function quiet(fn) { return 1; }',
      method: 'function () { (flag ? quiet : external.fn)(() => this[key]()); }',
      changed: true,
    },
    {
      name: 'a callee chosen by a nullish default, given a callback that dispatches',
      setup: 'const key = "x"; function quiet(fn) { return 1; }',
      method: 'function () { (external.fn ?? quiet)(() => this[key]()); }',
      changed: true,
    },
    {
      name: 'a callee chosen between a local function and an unknown one, given a quiet callback',
      setup: 'function quiet(fn) { return 1; }',
      method: 'function () { (flag ? quiet : external.fn)(() => 1); }',
      changed: false,
    },
    {
      name: 'a quiet instance method handed on as a callback',
      setup:
        'class Reader { run(o) { return o.fixed; } } const reader = new Reader(); function use(fn, o) { fn(o); }',
      method: 'function () { use(reader.run, this); }',
      changed: false,
    },
    {
      name: 'an instance method handed on as a callback that a later assignment also replaces',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } function quiet(o) { return 1; } const reader = new Reader(); reader.run = quiet; function use(fn, o) { fn(o); }',
      method: 'function () { use(reader.run, this); }',
      changed: true,
    },
    {
      name: 'a quiet instance method handed on as a callback that a quiet assignment replaces',
      setup:
        'class Reader { run(o) { return o.fixed; } } function quiet(o) { return 1; } const reader = new Reader(); reader.run = quiet; function use(fn, o) { fn(o); }',
      method: 'function () { use(reader.run, this); }',
      changed: false,
    },
    {
      name: 'a literal method handed on as a callback that a later assignment also replaces',
      setup:
        'const key = "x"; const helpers = { inspect(o) { o[key](); } }; helpers.inspect = (o) => 1; function use(fn, o) { fn(o); }',
      method: 'function () { use(helpers.inspect, this); }',
      changed: true,
    },
    {
      name: 'a quiet literal method handed on as a callback',
      setup: 'const helpers = { inspect(o) { return o.fixed; } }; function use(fn, o) { fn(o); }',
      method: 'function () { use(helpers.inspect, this); }',
      changed: false,
    },
    {
      name: 'a named callee chosen between a local function and an unknown one',
      setup:
        'const key = "x"; function quiet(fn) { return 1; } const selected = flag ? quiet : external.fn;',
      method: 'function () { selected(() => this[key]()); }',
      changed: true,
    },
    {
      name: 'a named callee that a later assignment gives an unknown value',
      setup:
        'const key = "x"; function quiet(fn) { return 1; } let selected = quiet; selected = external.fn;',
      method: 'function () { selected(() => this[key]()); }',
      changed: true,
    },
    {
      name: 'a named callee chosen by a nullish default',
      setup:
        'const key = "x"; function quiet(fn) { return 1; } const selected = external.fn ?? quiet;',
      method: 'function () { selected(() => this[key]()); }',
      changed: true,
    },
    {
      name: 'a named callee chosen among alternatives, given a quiet callback',
      setup: 'function quiet(fn) { return 1; } const selected = flag ? quiet : external.fn;',
      method: 'function () { selected(() => 1); }',
      changed: false,
    },
    {
      name: 'a named callee that is never reassigned, ignoring a callback',
      setup: 'const key = "x"; function quiet(fn) { return 1; } const selected = quiet;',
      method: 'function () { selected(() => this[key]()); }',
      changed: false,
    },
    {
      name: 'a setter of a local object that dispatches by a computed key, run by an assignment',
      setup: 'const key = "x";',
      method:
        'function () { const owner = this; const helper = { set value(v) { owner[key](); } }; helper.value = 1; }',
      changed: true,
    },
    {
      name: 'a setter of a constructed instance that dispatches by a computed key, run by an assignment',
      setup:
        'const key = "x"; class Holder { constructor(public owner: any) {} set value(v: number) { this.owner[key](); } }',
      method: 'function () { const holder = new Holder(this); holder.value = 1; }',
      changed: true,
    },
    {
      name: 'a compound assignment that runs a setter dispatching by a computed key',
      setup: 'const key = "x";',
      method:
        'function () { const owner = this; const helper = { get value() { return 1; }, set value(v) { owner[key](); } }; helper.value += 1; }',
      changed: true,
    },
    {
      name: 'a setter that dispatches by a computed key, for a property the method never writes',
      setup: 'const key = "x";',
      method:
        'function () { const owner = this; const helper = { set other(v) { owner[key](); }, value: 1 }; helper.value = 2; }',
      changed: false,
    },
    {
      name: 'a setter that answers a constant, run by an assignment',
      setup: '',
      method: 'function () { const helper = { set value(v) { return 1; } }; helper.value = 1; }',
      changed: false,
    },
    {
      name: 'a getter of a local object that delegates to a sibling method through this',
      setup: 'const key = "x";',
      method:
        'function () { const owner = this; const helper = { get value() { return this.inspect(); }, inspect() { owner[key](); } }; return helper.value; }',
      changed: true,
    },
    {
      name: 'an instance getter that delegates to a sibling method through this',
      setup:
        'const key = "x"; class Holder { constructor(public owner: any) {} get value() { return this.inspect(); } inspect() { this.owner[key](); } }',
      method: 'function () { return new Holder(this).value; }',
      changed: true,
    },
    {
      name: 'a setter of a local object that delegates to a sibling method through this',
      setup: 'const key = "x";',
      method:
        'function () { const owner = this; const helper = { set value(v) { this.inspect(); }, inspect() { owner[key](); } }; helper.value = 1; }',
      changed: true,
    },
    {
      name: 'a getter that delegates to a quiet sibling method through this',
      setup: '',
      method:
        'function () { const helper = { get value() { return this.inspect(); }, inspect() { return 1; } }; return helper.value; }',
      changed: false,
    },
    {
      name: 'an instance getter that delegates to a quiet sibling through this',
      setup:
        'class Holder { get value() { return this.inspect(); } inspect() { return 1; } other() { this[name](); } }',
      method: 'function () { return new Holder().value; }',
      changed: false,
    },
    {
      name: 'a fresh instance handed to a helper that calls one of its methods',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } function use(reader, o) { reader.run(o); }',
      method: 'function () { use(new Reader(), this); }',
      changed: true,
    },
    {
      name: 'a constant instance handed to a helper that calls one of its methods',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } const reader = new Reader(); function use(reader, o) { reader.run(o); }',
      method: 'function () { use(reader, this); }',
      changed: true,
    },
    {
      name: 'an instance handed to a helper, whose method delegates to a sibling through this',
      setup:
        'const key = "x"; class Reader { run(o) { this.inspect(o); } inspect(o) { o[key](); } } function use(reader, o) { reader.run(o); }',
      method: 'function () { use(new Reader(), this); }',
      changed: true,
    },
    {
      name: 'an instance handed to a constructor that calls one of its methods',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } class Use { constructor(reader, o) { reader.run(o); } }',
      method: 'function () { new Use(new Reader(), this); }',
      changed: true,
    },
    {
      name: 'a quiet instance handed to a helper that calls one of its methods',
      setup:
        'class Reader { run(o) { return o.fixed; } } function use(reader, o) { reader.run(o); }',
      method: 'function () { use(new Reader(), this); }',
      changed: false,
    },
    {
      name: 'an instance handed to a helper that never reads it',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } function ignore(reader, o) { return o.fixed; }',
      method: 'function () { ignore(new Reader(), this); }',
      changed: false,
    },
    {
      name: 'an instance of a built-in class handed to a helper',
      setup: 'function use(list, o) { list.set(o, 1); }',
      method: 'function () { use(new Map(), this); }',
      changed: false,
    },
    {
      name: 'an instance handed to a helper that is invoked through call',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } function use(reader, o) { reader.run(o); }',
      method: 'function () { use.call(null, new Reader(), this); }',
      changed: true,
    },
    {
      name: 'an instance that a helper invoked through call runs on, calling its method through this',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } function use(o) { this.run(o); }',
      method: 'function () { use.call(new Reader(), this); }',
      changed: true,
    },
    {
      name: 'a method of an instance that a local factory returns',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } function make() { return new Reader(); }',
      method: 'function () { make().run(this); }',
      changed: true,
    },
    {
      name: 'a method of an instance that a factory returns, kept under a name',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } function make() { return new Reader(); }',
      method: 'function () { const reader = make(); reader.run(this); }',
      changed: true,
    },
    {
      name: 'a method of an instance that an arrow factory returns',
      setup:
        'const key = "x"; class Reader { run(o) { o[key](); } } const make = () => new Reader();',
      method: 'function () { make().run(this); }',
      changed: true,
    },
    {
      name: 'a method of an object that a local factory returns',
      setup: 'const key = "x"; function make() { return { run(o) { o[key](); } }; }',
      method: 'function () { make().run(this); }',
      changed: true,
    },
    {
      name: 'a method of one of two instances that a local factory may return',
      setup:
        'const key = "x"; class Quiet { run(o) { return o.fixed; } } class Loud { run(o) { o[key](); } } function make() { return flag ? new Quiet() : new Loud(); }',
      method: 'function () { make().run(this); }',
      changed: true,
    },
    {
      name: 'a quiet method of an instance that a local factory returns',
      setup:
        'class Reader { run(o) { return o.fixed; } other(o) { o[name](); } } function make() { return new Reader(); }',
      method: 'function () { make().run(this); }',
      changed: false,
    },
    {
      name: 'a method of what a factory answers that the code does not show',
      setup: 'function make() { return external.reader; }',
      method: 'function () { make().run(this); }',
      changed: false,
    },
    {
      name: 'a static method that delegates to a sibling through this',
      setup:
        'const key = "x"; class Reader { static run(o) { this.inspect(o); } static inspect(o) { o[key](); } }',
      method: 'function () { Reader.run(this); }',
      changed: true,
    },
    {
      name: 'a static method of a class kept under another name, delegating through this',
      setup:
        'const key = "x"; class Reader { static run(o) { this.inspect(o); } static inspect(o) { o[key](); } } const Alias = Reader;',
      method: 'function () { Alias.run(this); }',
      changed: true,
    },
    {
      name: 'a static method whose base delegates through this to an override',
      setup:
        'const key = "x"; class Base { static run(o) { this.inspect(o); } static inspect(o) { return o.fixed; } } class Reader extends Base { static inspect(o) { o[key](); } }',
      method: 'function () { Reader.run(this); }',
      changed: true,
    },
    {
      name: 'a quiet static method delegating through this to a quiet sibling',
      setup:
        'class Reader { static run(o) { this.inspect(o); } static inspect(o) { return o.fixed; } static other(o) { o[name](); } }',
      method: 'function () { Reader.run(this); }',
      changed: false,
    },
    {
      name: 'a static method the class inherits from a built-in base',
      setup: 'class Reader extends Array { static run(o) { o[name](); } }',
      method: 'function () { Reader.from([this]); }',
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
