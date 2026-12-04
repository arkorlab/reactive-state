import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changedReferences } from '../src/compiler/cross-targets.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('a bound native property definition on a fresh array', () => {
  it.each([
    {
      setup: 'const decorators={}; class Reader { constructor(@(decorators[name]()) x) {} }',
      method: 'function(){new Reader(1);}',
      changed: false,
    },
    {
      setup: 'const decorators={};',
      method: 'function(){class Reader { constructor(@(decorators[name]()) x) {} }}',
      changed: true,
    },
    {
      setup:
        'class Parent { inspect() {this.effect();} } class Reader extends Parent {run(){super.inspect();} effect(){this[name]();}} class Quiet {effect(){return 1;}}',
      method: 'function(){new Reader().run.bind(...[new Quiet()])();}',
      changed: false,
    },
    {
      setup:
        'const owner={}; class Base { run=(cb)=>cb(); constructor(){this.run(()=>owner[key]());}} class Reader extends Base {run=(_cb)=>1;}',
      method: 'function(){new Reader();}',
      changed: true,
    },
    {
      setup:
        'class Reader {constructor(o){this.run(o);return {run(){return 1;}};} run(o){o[key]();}}',
      method: 'function(){new Reader(this);}',
      changed: true,
    },
    {
      setup:
        'class Loud { run(){this.check();} check(){this[name]();} } class Quiet {check(){ return 1; }}',
      method: 'function(){new Loud().run.call(new Quiet());}',
      changed: false,
    },
    {
      setup:
        'class Quiet { run(){this.check();} check(){return 1;} } class Loud {check(){this[name]();}}',
      method: 'function(){new Quiet().run.apply(new Loud(),[]);}',
      changed: true,
    },
    {
      setup:
        'class Quiet { run(){this.check();} check(){return 1;} } class Loud {check(){this[name]();}}',
      method: 'function(){new Quiet().run.bind(new Loud())();}',
      changed: true,
    },
    {
      setup:
        'class Quiet { run=()=>this.check(); check(){return 1;} } class Loud {check(){this[name]();}}',
      method: 'function(){new Quiet().run.call(new Loud());}',
      changed: false,
    },
    {
      setup: '',
      method:
        'function(){const owner=this; class Reader { run(){owner.push(1);} } new Reader().run();}',
      changed: false,
    },
    {
      setup: '',
      method:
        'function(){class Reader { run(o){const self=this;self.check(o);} check(o){o[name]();} } new Reader().run(this);}',
      changed: true,
    },
    {
      setup: 'const decorators={};',
      method: 'function(){ class Reader { @(decorators[name]()) value=1; } new Reader(); }',
      changed: true,
    },
    {
      setup: 'const helpers={run(o){this.inspect(o);},inspect(o){o[key]();}};',
      method: 'function(){helpers.run(this);}',
      changed: true,
    },
    {
      setup: 'const helpers={run(o){this.inspect(o);},inspect(o){return o.fixed;}};',
      method: 'function(){helpers.run(this);}',
      changed: false,
    },
    {
      setup:
        'class Base { inspect(o){o[name]();} } class Reader extends Base { run(o){super.inspect(o);} inspect(o){return 1;} }',
      method: 'function(){new Reader().run(this);}',
      changed: true,
    },
    {
      setup:
        'class Base { inspect(o){return o.fixed;} } class Reader extends Base { run(o){super.inspect(o);} inspect(o){o[name]();} }',
      method: 'function(){new Reader().run(this);}',
      changed: false,
    },
    {
      setup:
        'class Base { inspect(o){this.read(o);} } class Reader extends Base { run(o){super.inspect(o);} read(o){o[name]();} }',
      method: 'function(){new Reader().run(this);}',
      changed: true,
    },
    {
      setup: 'class Reader extends Other { run(o){super.inspect(o);} }',
      method: 'function(){new Reader().run(this);}',
      changed: true,
    },
    {
      setup: 'class Reader { constructor(o){this.run(o);} run(o){o[name]();} }',
      method: 'function(){new Reader(this);}',
      changed: true,
    },
    {
      setup: 'class Reader { constructor(o){this.run(o);} run(o){return o.fixed;} }',
      method: 'function(){new Reader(this);}',
      changed: false,
    },
    {
      setup:
        'class Base { run(o){this.inspect(o);} inspect(o){return o.fixed;} } class Reader extends Base { inspect(o){o[name]();} }',
      method: 'function(){new Reader().run(this);}',
      changed: true,
    },
    {
      setup:
        'class Base { run(o){this.inspect(o);} inspect(o){o[name]();} } class Reader extends Base { inspect(o){return o.fixed;} }',
      method: 'function(){new Reader().run(this);}',
      changed: false,
    },
    {
      setup: 'class Reader { field=this.check(); check(){this[name]();} }',
      method: 'function(){new Reader();}',
      changed: true,
    },
    {
      setup: 'class Reader { run(o){this.read(o);} read(o){o[name]();} }',
      method: 'function(){new Reader().run(this);}',
      changed: true,
    },
    {
      setup: 'class Reader { run(o){this.read(o);} read(o){return o.fixed;} }',
      method: 'function(){new Reader().run(this);}',
      changed: false,
    },
    {
      setup: 'class Reader { constructor(fn,o){fn(o);} }',
      method: 'function(){new Reader(o=>o[name](),this);}',
      changed: true,
    },
    {
      setup: 'function check(o){o[name]();} class Reader { constructor(fn,o){fn(o);} }',
      method: 'function(){new Reader(check,this);}',
      changed: true,
    },
    {
      setup: 'function check(o){o[name]();} class Reader { constructor(fn,o){void o.fixed;} }',
      method: 'function(){new Reader(check,this);}',
      changed: false,
    },
    { setup: '', method: 'function(){ class Reader { [this[name]()] = 1; } }', changed: true },
    {
      setup: 'const o={}; class Reader { [o[name]()] = 1; }',
      method: 'function(){new Reader();}',
      changed: false,
    },
    { setup: '', method: 'function(){new Map();}', changed: false },
    {
      setup: 'class Map {constructor(){this[name]();}}',
      method: 'function(){new Map();}',
      changed: true,
    },
    {
      setup: 'class Reader { constructor(o) { o[name](); } }',
      method: 'function () { new Reader(this); }',
      changed: true,
    },
    {
      setup: 'class Reader { constructor(o) { return o.fixed; } }',
      method: 'function () { new Reader(this); }',
      changed: false,
    },
    {
      setup: 'class Reader { run(o) { o[name](); } }',
      method: 'function () { new Reader().run(this); }',
      changed: true,
    },
    {
      setup: 'class Reader { run(o) { return o.fixed; } other(o) { o[name](); } }',
      method: 'function () { new Reader().run(this); }',
      changed: false,
    },
    {
      setup: 'class Base { run(o) { o[name](); } } class Reader extends Base {}',
      method: 'function () { new Reader().run(this); }',
      changed: true,
    },
    {
      setup: 'class Reader { run = (o) => o[name](); }',
      method: 'function () { new Reader().run(this); }',
      changed: true,
    },
    {
      setup: 'class Reader { run(o) { o[name](); } }',
      method: 'function () { const r=new Reader(); r.run(this); }',
      changed: true,
    },
    {
      setup: 'class Reader { constructor(o) { o[name](); } } class Child extends Reader {}',
      method: 'function () { new Child(this); }',
      changed: true,
    },
    {
      setup: 'class Reader { constructor(o) { (function unused(){o[name]();}); } }',
      method: 'function () { new Reader(this); }',
      changed: false,
    },
    {
      setup: 'function inspect(o) { o[name](); } function make() { return inspect; }',
      method: 'function () { inspect.call(null, this); }',
      changed: true,
    },
    {
      setup: 'function inspect(o) { o[name](); } function make() { return inspect; }',
      method: 'function () { inspect.apply(null, [this]); }',
      changed: true,
    },
    {
      setup: 'function inspect(o) { o[name](); } function make() { return inspect; }',
      method: 'function () { Reflect.apply(inspect,null,[this]); }',
      changed: true,
    },
    {
      setup: 'function inspect(o) { o[name](); } function make() { return inspect; }',
      method: 'function () { inspect.bind(null)(this); }',
      changed: true,
    },
    {
      setup: 'function inspect(o) { o[name](); } function make() { return inspect; }',
      method: 'function () { make()(this); }',
      changed: true,
    },
    {
      setup: 'function inspect(o) { return o.fixed; } function make() { return inspect; }',
      method: 'function () { inspect.call(null, this); }',
      changed: false,
    },
    {
      setup: 'function inspect(o) { return o.fixed; } function make() { return inspect; }',
      method: 'function () { inspect.apply(null, [this]); }',
      changed: false,
    },
    {
      setup: 'function inspect(o) { return o.fixed; } function make() { return inspect; }',
      method: 'function () { inspect.bind(null)(this); }',
      changed: false,
    },
    {
      setup: 'function inspect(o) { return o.fixed; } function make() { return inspect; }',
      method: 'function () { make()(this); }',
      changed: false,
    },
    {
      setup: 'function inspect(o) { o[name](); } function use(fn, o) { fn(o); }',
      method: 'function () { use(inspect, this); }',
      changed: true,
    },
    {
      setup: 'function inspect(o) { return o.fixed; } function use(fn, o) { fn(o); }',
      method: 'function () { use(inspect, this); }',
      changed: false,
    },
    {
      setup: 'function inspect(o) { o[name](); } ',
      method: 'function () { [this].forEach(inspect); }',
      changed: true,
    },
    {
      setup: 'function inspect(o) { return o.fixed; } ',
      method: 'function () { [this].forEach(inspect); }',
      changed: false,
    },
    {
      setup: 'function inspect(o) { o[name](); } function ignore(fn, o) { return o.fixed; }',
      method: 'function () { ignore(inspect, this); }',
      changed: false,
    },
    {
      setup: 'function inspect(o) { o[name](); } function use(fn, owner) { arguments[0](owner); }',
      method: 'function () { use(inspect, this); }',
      changed: true,
    },
    { setup: '', method: '() => 1', changed: false },
    {
      setup: 'function make() { return function () { this[name](); }; }',
      method: 'make()',
      changed: true,
    },
    { setup: 'function make() { return () => 1; }', method: 'make()', changed: false },
    { setup: 'const list = [function () { this[name](); }];', method: 'list[0]', changed: true },
    {
      setup: 'function helper(o) { o[name](); }',
      method: 'function () { helper(this); }',
      changed: true,
    },
    {
      setup: 'function helper(o) { return o.fixed; }',
      method: 'function () { return helper(this); }',
      changed: false,
    },
    {
      setup: 'function a(o) { b(o); } function b(o) { a(o); o[name](); }',
      method: 'function () { a(this); }',
      changed: true,
    },
    { setup: 'const methods={edit() { this[name](); }};', method: 'methods.edit', changed: true },
    { setup: 'const methods={edit() { return 1; }};', method: 'methods.edit', changed: false },

    {
      setup: 'function unrelated(other, key) { other[key](); }',
      method: '() => 1',
      changed: false,
    },
    { setup: 'const labels = {}; labels[locale]();', method: '() => 1', changed: false },
    { setup: '', method: 'function () { this[name](); }', changed: true },
    {
      setup: 'function edit() { this[name](); } const selected = edit;',
      method: 'selected',
      changed: true,
    },
    { setup: 'function edit() { this.fixed(); }', method: 'edit', changed: false },
  ])('tracks the installed method $method after $setup', ({ setup, method, changed }) => {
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

    expect(changedReferences(call, receiver).includes(receiver)).toBe(changed);
  });
});
