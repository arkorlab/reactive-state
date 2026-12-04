import path from 'node:path';

import {
  type CallExpression,
  type SourceFile,
  isCallExpression,
  isClassDeclaration,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  type Node,
} from 'typescript/ast';
import { describe, expect, it, assert, vi } from 'vitest';

import { importedClasses } from '../src/compiler/cross-imported-classes.ts';
import { importedRawBufferWrites } from '../src/compiler/cross-imported-raw-buffer.ts';
import { lentToUnfollowed } from '../src/compiler/cross-lent-origins.ts';
import { returnedOrigins } from '../src/compiler/cross-write-returns.ts';
import { type WriteReading, writtenAcross } from '../src/compiler/cross-writes.ts';
import { rememberPrototypeLending } from '../src/compiler/native-prototype-lending.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { handedCallees } from '../src/compiler/write-handed-callees.ts';
import { declaredMethod } from '../src/compiler/write-handed-classes.ts';
import { outsideOf } from '../src/compiler/write-handed-importers.ts';
import { formalsWritten } from '../src/compiler/write-handed-uses.ts';
import { handedKept, handedValues } from '../src/compiler/write-handed-values.ts';

/** Run each reader while its parsed modules are alive; only modules in this fixture may be parsed. */
function inspect<T>(
  modules: Readonly<Record<string, string>>,
  read: (context: WriteReading) => T,
): T {
  using api = openTypeScript();
  using resources = new DisposableStack();
  const files = new Map<string, SourceFile>();
  for (const [name, source] of Object.entries(modules))
    files.set(path.resolve(name), resources.use(parseModule(api, name, source)).sourceFile);
  const reading: WriteReading = {
    parse: (name) => {
      const file = files.get(path.resolve(name));
      assert.ok(file, name);
      return file;
    },
    targetOf: (specifier, from) =>
      specifier.startsWith('./') ? path.resolve(path.dirname(from), specifier) : undefined,
    commits: () => false,
    files: [...files.keys()],
  };
  return read(reading);
}

function lastCall(file: SourceFile): CallExpression {
  let answer: CallExpression | undefined;
  const visit = (node: Node): void => {
    node.forEachChild(visit);
    if (isCallExpression(node)) answer = node;
  };
  file.forEachChild(visit);
  assert.ok(answer);
  return answer;
}

describe('callable writes and discarded return values', () => {
  it.each([
    [
      'function id(x) { return x; } function forward(x) { return id(x); }',
      'forward(box) as unknown;',
      false,
    ],
    ['function id(x) { return x; } function forward(x) { return id(x); }', 'forward(box)!;', false],
    [
      'function id(x) { return x; } function forward(x) { return id(x); }',
      'forward(box) satisfies unknown;',
      false,
    ],
    [
      'function id(x) { return x; } function forward(x) { return id(x); }',
      'const chosen = (forward(box), 1);',
      false,
    ],
    [
      'function id(x) { return x; } function forward(x) { return id(x); }',
      'const chosen = (1, forward(box));',
      true,
    ],
    ['function update(x) { x.label = 1; }', 'update(box) as unknown;', true],
  ] as const)('uses %s in %s', (declare, call, expected) => {
    const values = inspect({ 'app.ts': `${declare} const box = {}; ${call}` }, (reading) => {
      return handedValues(lastCall(reading.parse('app.ts')), handedCallees(reading)).map(
        ({ value }) => value.getText(),
      );
    });

    expect(values.includes('box')).toBe(expected);
  });

  it.each([
    ['class Setup { static { this.run = (x) => { x.label = 1; }; } } Setup.run(box);', true],
    [
      'class Setup { static { this.other = (x) => { x.label = 1; }; } static run(x) {} } Setup.run(box);',
      false,
    ],
    [
      'function choose(flag) { if (flag) return x => { x.label = 1; }; return 0; } const fn = choose(flag); fn(box);',
      true,
    ],
    [
      'function choose(flag) { if (flag) return x => {}; return 0; } const fn = choose(flag); fn(box);',
      false,
    ],
    ...(
      [
        ['{ run: update }', true],
        ['{ run }', true],
        ['{ ...{ run: update } }', true],
        ['{ run: look }', false],
        ['{ ...{ run: look } }', false],
        ['{ run: libraryMethod }', true],
        ['{ ...unknownSettings }', true],
        ['{ run: 0 }', false],
        ['{}', false],
      ] as const
    ).map(([alternative, expected]) => {
      return [
        `function update(x){x.label=1;} function look(x){} const run=update;
        function choose(flag){if(flag)return {run(x){}}; return ${alternative};} choose(flag).run(box);`,
        expected,
      ] as const;
    }),
    [
      'const run=x=>{x.count++;}; function choose(flag){if(flag)return {run:x=>{}}; return {run};} const selected=choose(flag); selected.run(box);',
      true,
    ],
    [
      'function choose(flag, undefined){if(flag)return {run(_box){}};return {...{run:undefined}};} choose(flag,externalHandler).run?.(box);',
      true,
    ],
    ...(
      [
        ['{ ...{ enabled: false } }', false],
        ['{ ...options }', false],
        ['{ ...{ ...options } }', false],
        ['{ ...{ run: undefined } }', false],
        ['{ ...settings }', true],
        ['{ ...{ run(x) { x.count++; } } }', true],
      ] as const
    ).map(([other, expected]) => {
      return [
        `const options={enabled:false}; function choose(flag){ if(flag)return {run(_box){}}; return ${other}; } choose(flag).run?.(box);`,
        expected,
      ] as const;
    }),
  ] as const)('reads the implementation called by %s', (source, expected) => {
    const values = inspect({ 'app.ts': `const box = {}; ${source}` }, (reading) => {
      return handedValues(lastCall(reading.parse('app.ts')), handedCallees(reading)).map(
        ({ value }) => value.getText(),
      );
    });

    expect(values.includes('box')).toBe(expected);
  });

  it.each([
    ['class Setup { static { this.run = x => { x.label = 1; }; } } Setup.run(box);', true],
    ['class Setup { static run(x) { x.label = 1; } } Setup.run(box);', true],
    ['class Setup { static { this.other = x => { x.label = 1; }; } } Setup.run(box);', false],
  ] as const)('retains a known static implementation in %s', (source, found) => {
    const selected = inspect({ 'app.ts': source }, (reading) => {
      const { expression } = lastCall(reading.parse('app.ts'));
      return handedCallees(reading, reading.files).functionsOf(expression, []).functions;
    });

    expect(selected.length > 0).toBe(found);
  });

  it.each([
    [
      'const box = { f() {} }; function update() { this.f = unknown; } Reflect.apply(update, box, []); box.f(obj);',
      true,
    ],
    [
      'const box = { f() {} }; function inspect() {} Reflect.apply(inspect, box, []); box.f(obj);',
      false,
    ],
    [
      'const box = { f() {} }; Array.from([0], function update() { this.f = unknown; }, box); box.f(obj);',
      true,
    ],
    ['const box = { f() {} }; Array.from([0], () => 0, box); box.f(obj);', false],
    [
      'const box = { f() {}, ...{ f() { this.f = unknown; } } }; box.f.call(box); box.f(obj);',
      true,
    ],
    [
      'const box = { ...{ f() { this.f = unknown; } }, f() {} }; box.f.call(box); box.f(obj);',
      false,
    ],
    ['String.prototype.decorate = function (x) { x.label = 1; }; "text".decorate(obj);', true],
    ['RegExp.prototype.decorate = function (x) { x.label = 1; }; /r/.decorate(obj);', true],
    ['"text".includes(obj);', false],
    ['/r/.test(obj);', false],
  ] as const)('recognizes whether this call may write an actual in %s', (source, expected) => {
    const changed = inspect({ 'app.ts': `const obj = {}; ${source}` }, (reading) => {
      const call = lastCall(reading.parse('app.ts'));
      const resolved = handedCallees(reading, reading.files);
      return handedValues(call, resolved).some(({ value }) => value.getText() === 'obj');
    });

    expect(changed).toBe(expected);
  });

  it.each([
    ['export function run(rows) { return rows.map(row => row.id); }', false],
    ['export function run(params) { return params.rows.filter(row => row); }', false],
    ['export function run(rows) { return rows.filter(Boolean).map(row => row.id); }', false],
    ['export function run(rows) { rows.forEach(row => row.id++); }', true],
    [
      'export function run(params:{rows:Selection}){params.rows.forEach(()=>{});} class Selection { visits=0; forEach(cb){this.visits++;cb();} }',
      true,
    ],
    [
      'export function run(params:{group:{rows:Selection}}){params.group.rows.forEach(()=>{});} class Selection { forEach(){this.saved=true;} }',
      true,
    ],
    [
      'export function run(params:Input){params.rows.forEach(()=>{});} type Input={rows:Selection}; class Selection { forEach(){this.saved=true;} }',
      true,
    ],
    ['export function run(params:{rows:readonly number[]}){params.rows.forEach(()=>{});}', false],
    ['export function run(params:{rows:Map<string,number>}){params.rows.forEach(()=>{});}', false],
    [
      'export function run(params:Input){params.rows.forEach(()=>{});} interface Input {rows: Selection | number[]} class Selection { forEach(){this.saved=true;} }',
      true,
    ],
    [
      'export function run(rows) { rows.map = function() { this.x = 1; }; rows.map(() => 0); }',
      true,
    ],
    [
      'function run(params) { params.rows.map(() => 0); } run({ rows: { map(){this.x=1;} } });',
      true,
    ],
    ['function run(target) { target.map(() => 0); } run(custom);', true],
    ['function run(target) { target.filter(() => true); } run(custom);', true],
    ['function run(target) { target.reduce(() => 0, 0); } run(custom);', true],
    ['function run(target) { target.map(() => 0); } run([]);', false],
    ['function run(rows) { rows.filter(x=>true).map(x=>x.id); } run([]);', false],
    [
      'function run(rows) { rows.slice().filter(x=>true).map(x=>x.id); } run(Array.of({id:0}));',
      false,
    ],
    [
      'function run(rows) { const selected=rows.filter(x=>true); selected.map(x=>x.id); } run([]);',
      false,
    ],
    ['function run(rows) { rows.filter(x=>true).map(x=>x.id++); } run([{id:0}]);', true],
    ['function run(rows) { rows.filter(x=>true).map(x=>x.id); } run(custom);', true],
    [
      'function run(rows) { rows.filter(x=>true).map(x=>x.id); } run({filter(){return custom;}});',
      true,
    ],
    [
      'export function project(rows){read(rows);}function read(items){items.filter(x=>true).map(x=>x.id);}',
      false,
    ],
    [
      'export function project(rows){forward(rows);}function forward(input){read(input);}function read(items){items.slice().filter(x=>true).map(x=>x.id);}',
      false,
    ],
    [
      'export function project(rows){read(rows);}function read(items){items.filter(x=>true).map(x=>x.id++);}',
      true,
    ],
    [
      'export function project(rows){rows.filter=function(){this.pop();};read(rows);}function read(items){items.filter(x=>true).map(x=>x.id);}',
      true,
    ],
    ['function run(target) { target.map(() => 0); } run(new Array(2));', false],
    [
      'export function project(rows){read(rows);}function read(items){items.map(row=>row.id);}',
      false,
    ],
    [
      'export function project(rows){forward(rows);}function forward(value){read(value);}function read(items){items.map(row=>row.id);}',
      false,
    ],
    [
      'export function project(rows){read(rows);}function read(items){items.map(row=>row.id++);}',
      true,
    ],
    [
      'export function project(rows){rows.map=function(){this.pop();};read(rows);}function read(items){items.map(row=>row.id);}',
      true,
    ],

    ['function run(target) { target.map(() => 0); } run(Array.from([1]));', false],
    ['function read(options){options.rows.slice().map(row=>row.id);}read({rows:[]});', false],
    [
      'function read(options){options.rows.forEach(row=>row.id);}const opts={rows:[]};opts.rows=custom;read(opts);',
      true,
    ],
    [
      'function read(options){options.rows.forEach(row=>row.id);}const opts={rows:[]};opts.rows.forEach=function(){this.changed=true};read(opts);',
      true,
    ],
    [
      'function read(options){options.rows.forEach(row=>row.id);}const opts={rows:[]};opts.label="changed";read(opts);',
      false,
    ],
    ['function read(options){options.rows.forEach(row=>row.id);}read({rows:[]});', false],
    [
      'function read(opts){opts.group.rows.forEach(row=>row.id);}const group={rows:[]};group.rows.forEach=function(){this.pop();};read({group});',
      true,
    ],
    [
      'function read(opts){opts.group.rows.forEach(row=>row.id);}const group={rows:[]};const alias=group;group.rows.forEach=function(){this.pop();};read({group:alias});',
      true,
    ],
    [
      'function read(opts){opts.rows.forEach(row=>row.id);}const group={rows:[]};group.rows.forEach=function(){this.pop();};read(group as Shape);',
      true,
    ],
    [
      'function read(opts){opts.group.rows.forEach(row=>row.id);}const group={rows:[]};group.label=2;read({group});',
      false,
    ],
    [
      'function read(options){options.nested.rows.map(row=>row.id);}read({nested:{rows:[]}});',
      false,
    ],
    ['function read(options){options.rows.forEach(row=>row.id++);}read({rows:[{id:1}]});', true],
    [
      'function read(options){options.rows.forEach(row=>row.id);}read({rows:{forEach(){this.updated=true;}}});',
      true,
    ],
    [
      'function read(options){options.rows.forEach(row=>row.id);}read({rows:[]});read({rows:custom});',
      true,
    ],
    [
      'function read(rows){rows.map(row=>row.id);}Object.values=()=>custom;read(Object.values({}));',
      true,
    ],
    [
      'function read(rows){rows.map(row=>row.id);}Reflect.ownKeys=()=>custom;read(Reflect.ownKeys({}));',
      true,
    ],
    [
      'function read(rows){rows.map(row=>row.id);}Object.entries=()=>custom;read(Object.values({}));',
      false,
    ],
    ['function run(rows){rows.map(row=>row.id);}run(Object.values(records));', false],
    ['function run(rows){rows.map(row=>row[1]);}run(Object.entries(records));', false],
    ['function run(rows){rows.map(row=>row.id++);}run(Object.values(records));', true],
    ['function run(rows){rows.slice().map(row=>row.id);}run(Object.values(records));', false],
    [
      'function run(rows){rows.map(row=>row.id);}const Object={values:()=>custom};run(Object.values(records));',
      true,
    ],
    ['function run(target) { target.map(() => 0); } run(new Uint8Array(2));', false],
    ['function run(target) { target.reduce(() => 0, 0); } run(Uint8Array.of(2));', false],
    ['function run(target) { target.forEach(() => 0); } run(new Map());', false],
    ['function run(target) { target.map(() => 0); } run(new Widget());', true],
    [
      'function read(rows){rows.forEach(()=>{});}function make(){return function(){this.count++;};}read(flag?[]:{forEach:make()});',
      true,
    ],
    [
      'function read(rows){rows.forEach(()=>{});}function make(){return function(){return 1;};}read(flag?[]:{forEach:make()});',
      false,
    ],
    [
      'function read(rows){rows.forEach(()=>{});}function make(){return ()=>0;}read(flag?[]:{forEach:make()});',
      false,
    ],
    [
      'function read(rows){rows.forEach(()=>{});}function make(){return function(){this.count++;};}const forEach=make();read(flag?[]:{forEach});',
      true,
    ],
    ['function read(rows){rows.forEach(()=>{});}read(flag?[]:{forEach:dependency()});', true],
    ['function read(rows){rows.forEach(()=>{});}read(flag?[]:{forEach:0});', false],
    [
      'function read(rows){rows.forEach(()=>{});}function method(){return function(){this.count++;};}read(flag?[]:{...{forEach:method()}});',
      true,
    ],
    [
      'function read(rows){rows.forEach(()=>{});}function method(){return function(){this.count++;};}const defaults={forEach:method()};read(flag?[]:{...defaults});',
      true,
    ],
    [
      'function read(rows){rows.forEach(()=>{});}function method(){return function(){this.count++;};}read(flag?[]:{__proto__:{forEach:method()}});',
      true,
    ],
    [
      'function read(rows){rows.forEach(()=>{});}function method(){return function(){this.count++;};}read(flag?[]:{...{forEach:method()},forEach(){}});',
      false,
    ],
    [
      'function read(rows){rows.forEach(()=>{});}function method(){return function(){this.count++;};}const defaults={__proto__:{forEach:method()}};read(flag?[]:{...defaults});',
      false,
    ],
    [
      'function read(rows){rows.forEach(()=>{});}function method(){return function(){this.count++;};}const defaults={forEach:()=>0};read(flag?[]:{forEach:method(),...defaults});',
      false,
    ],
    [
      'function read(rows){rows.forEach(()=>{});}function method(){return function(){this.count++;};}const defaults={forEach:method()};read(flag?[]:{forEach(){},...defaults});',
      true,
    ],
    ['function run(target) { target.map(() => 0); } run({ map() {} });', false],
    ['function run(target) { target.map(() => 0); } run({ map() { this.value = 1; } });', true],
  ] as const)('checks the actual method receiver in %s', (source, expected) => {
    const written = inspect({ 'app.ts': source }, (reading) => {
      const file = reading.parse('app.ts');
      const fn = file.statements[0];
      assert.ok(fn);
      return formalsWritten(fn, handedCallees(reading, reading.files)).positions.has(0);
    });

    expect(written).toBe(expected);
  });

  it.each([
    ['{}', 'Object', true],
    ['{}', 'Array', false],
    ['{run:0}', 'Object', false],
    ['{__proto__:null}', 'Object', false],
    ['[]', 'Object', true],
    ['{__proto__:{}}', 'Object', true],
    ['[]', 'Array', true],
    ['[]', 'Number', false],
    ['[1]', 'Array', true],
    ['0', 'Number', true],
    ['0', 'String', false],
    ['"plain"', 'String', true],
    ['true', 'Boolean', true],
    ['0', 'Boolean', false],
  ] as const)(
    'retains unresolved method dispatch on %s when %s is open',
    (value, open, expected) => {
      const modules = {
        'app.ts': `function inspect(x){const holder=choose();holder.run(x);}function choose(){if(flag)return {run(){}};return ${value};}`,
      };
      const written = inspect(modules, (reading) => {
        const callees = handedCallees(reading, reading.files);
        const nativeOpen = callees.nativeOpen;
        vi.spyOn(callees, 'nativeOpen').mockImplementation(
          (name) => name === open || nativeOpen(name),
        );
        const fn = reading.parse('app.ts').statements[0];
        assert.ok(fn);
        return formalsWritten(fn, callees).positions.has(0);
      });

      expect(written).toBe(expected);
    },
  );

  it('classifies the same parsed database module separately in each reading', () => {
    const values = inspect(
      { 'app.ts': 'export const box = {}; function paint(x) { x.label = 1; } paint(box);' },
      (reading) => {
        const call = lastCall(reading.parse('app.ts'));
        const result = (name: string): string | undefined =>
          handedKept(call, handedCallees({ ...reading, database: { file: 'app.ts', name } }))?.text;
        return [result('box'), result('another'), result('box')];
      },
    );

    expect(values).toStrictEqual([undefined, 'box', undefined]);
  });
});

describe('receiver writes across ordinary module imports', () => {
  it.each([false, true])(
    'shares repeated type projections while preserving a distinct method (%s)',
    (method) => {
      const input = [
        'class Quiet{} class Writer{forEach(){this.changed=true;}}',
        'type Pair<T>={kind:"a",child:T}|{kind:"b",child:T};',
        `type Leaf={rows:Quiet}|${method ? '{rows:Writer}' : '{rows:Quiet}'};`,
        'function read(data:Pair<Pair<Pair<Leaf>>>) {data.child.child.child.rows.forEach(()=>{});}',
      ].join('\n');
      const result = inspect({ 'app.ts': input }, (reading) => {
        const call = lastCall(reading.parse('app.ts'));
        const callees = handedCallees(reading);
        let checks = 0;
        const found = declaredMethod(call.expression, 'forEach', {
          ...callees,
          classesOf: (callee) => {
            checks += 1;
            return callees.classesOf(callee);
          },
        });
        return { found, checks };
      });

      expect(result.found).toBe(method);
      expect(result.checks).toBeLessThanOrEqual(4);
    },
  );

  it.each([
    ['flag ? entries : []', false],
    ['flag ? [] : entries', false],
    ['flag ? entries : other ? [] : [{}]', false],
    ['flag ? entries : unknownRows', true],
    ['flag ? entries : {forEach(){this.changed=true;}}', true],
    ['true ? entries : {forEach(){this.changed=true;}}', false],
  ] as const)('follows an imported callback receiver through %s', (actual, expected) => {
    const modules = {
      'values.ts': 'export const entries=[{id:1}];',
      'app.ts': `import { entries } from './values.ts';function read(rows){rows.forEach(row=>row.id);}read(${actual});`,
    };
    const written = inspect(modules, (reading) => {
      const fn = reading.parse('app.ts').statements.find((one) => isFunctionDeclaration(one));
      assert.ok(fn);
      return formalsWritten(fn, handedCallees(reading, reading.files)).positions.has(0);
    });

    expect(written).toBe(expected);
  });

  it.each([
    ['rows.filter(x=>true).map(x=>x.id);', false],
    ['rows.filter(x=>true).map(x=>x.id++);', true],
  ] as const)('tracks an imported array through copies in %s', (body, expected) => {
    const modules = {
      'values.ts': 'export const entries=[{id:1}];',
      'app.ts': `import { entries } from './values.ts'; function read(rows){${body}} read(entries);`,
    };

    expect(
      inspect(modules, (reading) =>
        writtenAcross(reading.files ?? [], reading).has(path.resolve('values.ts')),
      ),
    ).toBe(expected);
  });

  it.each([
    ['entries.filter=()=>custom;', '', true],
    ['function install(rows){rows.filter=()=>custom;}install(entries);', '', true],
    [
      'const alias=entries;function install(rows){rows.filter=()=>custom;}install(alias);',
      '',
      true,
    ],
    ['', 'entries.filter=()=>custom;', true],
    ['', 'expose(entries);', true],
    ['function count(rows){return rows.length;}count(entries);', '', false],
    ['function select(rows){return rows;}select(entries).filter=function(){this.pop()};', '', true],
    [
      'function select(rows){return rows;}const alias=select(entries);alias.filter=function(){this.pop()};',
      '',
      true,
    ],
    ['function select(rows){return rows;}select(entries);', '', false],
    ['const list=entries;function count(rows){return rows.length;}count(list);', '', false],
  ] as const)('tracks an imported array method after %s %s', (atSource, inApp, expected) => {
    const modules = {
      'values.ts': `export const entries=[{id:1}];${atSource}`,
      'app.ts': `import {entries} from './values.ts'; import { expose } from 'external'; ${inApp} function read(rows){rows.filter(x=>true).map(x=>x.id);} read(entries);`,
    };

    const written = inspect(modules, (reading) => {
      const file = reading.parse('app.ts');
      const fn = file.statements.find((one) => isFunctionDeclaration(one));
      assert.ok(fn);
      return formalsWritten(fn, handedCallees(reading, reading.files)).positions.has(0);
    });

    expect(written).toBe(expected);
  });

  it.each([
    ['list.filter=function(){this.pop()};', true],
    ['list.label=1;', false],
    ['forward(list);', true],
    ['void list.length;', false],
  ] as const)('checks other importers of a second exported alias with %s', (use, expected) => {
    const modules = {
      'values.ts': 'export const entries=[{id:1}];export const list=entries;',
      'other.ts': ["import {list} from './values.ts';import {forward} from 'external';", use].join(
        '',
      ),
      'app.ts':
        "import {entries} from './values.ts';function read(rows){rows.filter(x=>true).map(x=>x.id);}read(entries);",
    };
    const written = inspect(modules, (reading) => {
      const fn = reading.parse('app.ts').statements.find((one) => isFunctionDeclaration(one));
      assert.ok(fn);
      return formalsWritten(fn, handedCallees(reading, reading.files)).positions.has(0);
    });

    expect(written).toBe(expected);
  });

  it.each([
    ['import * as store from "./state.ts"; export function run() { store.box.mutate(); }', true],
    ['import * as store from "./state.ts"; export function run() { store.box.inspect(); }', false],
    [
      'import * as store from "./state.ts"; const selected = store; export function run() { selected.box.mutate(); }',
      true,
    ],
    [
      'import * as store from "./state.ts"; const { box } = store; export function run() { box.mutate(); }',
      true,
    ],
    [
      'import * as store from "./state.ts"; const read = () => store; export function run() { read().box.mutate(); }',
      true,
    ],
    ['import { box } from "./state.ts"; export function run() { box.mutate(); }', true],
  ] as const)('reads the receiver in %s', (code, expected) => {
    const modules = {
      'values.ts': 'export const entry = { count: 0 };',
      'state.ts':
        'import { entry } from "./values.ts"; export const box = { entry, mutate() { this.entry.count++; }, inspect() { return this.entry.count; } };',
      'app.ts': code,
    };

    expect(
      inspect(modules, (reading) =>
        writtenAcross(reading.files ?? [], reading).has(path.resolve('values.ts')),
      ),
    ).toBe(expected);
  });

  it.each([
    ['new Tool();', false],
    ['consume(Tool);', true],
  ] as const)('reads the imported constructor in %s', (call, expected) => {
    const modules = {
      'state.ts': 'export class Tool {}',
      'app.ts': `import { Tool } from './state.ts'; import { consume } from 'external'; ${call}`,
    };
    const open = inspect(modules, (reading) => {
      const declaration = reading.parse('state.ts').statements[0];
      assert.ok(declaration && isClassDeclaration(declaration) && declaration.name);
      return outsideOf(declaration.name, { reading, files: reading.files }).open;
    });

    expect(open).toBe(expected);
  });

  it('skips data origins when reading imported classes', () => {
    const count = inspect({ 'app.ts': 'import data from "./config.json"; data;' }, (reading) => {
      const expression = reading.parse('app.ts').statements.at(-1);
      assert.ok(
        expression && isExpressionStatement(expression) && isIdentifier(expression.expression),
      );
      return importedClasses(expression.expression, reading).length;
    });

    expect(count).toBe(0);
  });
});

describe('ordered imported return origins', () => {
  it.each([
    [true, false],
    [false, true],
  ] as const)('follows member mode %s before %s', (first, second) => {
    const found = inspect(
      {
        'app.ts': 'import {get} from "./getter.ts"; get();',
        'getter.ts': 'import { box } from "./state.ts"; export function get() { return box; }',
        'state.ts': 'export const box = {};',
      },
      (reading) => {
        const resolving = { reading, seen: new Set<string>(), returns: new Set<string>() };
        return [first, second].map((memberCall) => {
          const held = {
            imported: { name: 'get', specifier: './getter.ts' },
            path: [],
            returned: [],
            ...(memberCall && { memberCall: true as const }),
          };
          return returnedOrigins(held, 'app.ts', resolving, (part) => {
            return [
              {
                holder: 'state.ts',
                name: part.imported.name,
                path: [memberCall ? 'kept' : 'ordinary'],
              },
            ];
          }).flatMap(({ path: keys }) => keys);
        });
      },
    );

    expect(found).toStrictEqual([first, second].map((mode) => [mode ? 'kept' : 'ordinary']));
  });

  it.each([
    ['makeReader()', ['app.ts', 'state.ts']],
    ['() => ({})', []],
  ] as const)('follows library methods supplied by %s', (method, expected) => {
    const found = inspect(
      {
        'app.ts': `import { box } from './state.ts'; import { item } from 'library'; function makeReader() { return () => box; } const selected = ${method}; Array.prototype.readSetting = selected; item.readSetting();`,
        'state.ts': 'export const box = {};',
      },
      (reading) => {
        rememberPrototypeLending(reading.files ?? [], reading.parse);
        const held = {
          imported: { name: 'item', specifier: 'library' },
          path: ['readSetting'],
          returned: [],
        };
        const origins = lentToUnfollowed(
          held,
          'app.ts',
          { reading, seen: new Set() },
          { followed: () => [], keptFollowed: () => [] },
        );
        return [...new Set(origins.map(({ holder }) => path.basename(holder)))].toSorted((a, b) =>
          a.localeCompare(b),
        );
      },
    );

    expect(found).toStrictEqual(expected);
  });
});

describe('imported backing storage through overridden view methods', () => {
  it.each([
    ['const view = new Uint8Array(buffer);', 'view.fill(1);', true],
    ['const view = new Uint8Array(buffer); view.fill = () => 3;', 'view.fill(1);', false],
    [
      'const view = new Uint8Array(buffer); const alias = view; alias.fill = () => 3;',
      'view.fill(1);',
      false,
    ],
    ['const view = new Uint8Array(buffer); view.set = () => 3;', 'view.fill(1);', true],
    ['const view = new Uint8Array(buffer); if (flag) view.fill = () => 3;', 'view.fill(1);', true],
    ['const view = new Uint8Array(buffer); view.fill(1);', 'view.fill = () => 3;', true],
    ['const view = new DataView(buffer); view.setUint8 = () => 3;', 'view.setUint8(0, 1);', false],
    [
      'const view = new Uint8Array(buffer); Uint8Array.prototype.fill = () => 3;',
      'view.fill(1);',
      false,
    ],
    ['const view = new DataView(buffer);', 'view.setUint8(0,1);', true],
  ] as const)('reads the buffer mutation of %s %s', (before, change, expected) => {
    const found = inspect(
      {
        'state.ts': 'export const buffer = new ArrayBuffer(12);',
        'app.ts': `import {buffer} from "./state.ts"; ${before} ${change}`,
      },
      (reading) => {
        const call = lastCall(reading.parse('app.ts'));
        return importedRawBufferWrites(call, undefined, reading).length > 0;
      },
    );

    expect(found).toBe(expected);
  });
});
