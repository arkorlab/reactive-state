import path from 'node:path';

import { type SourceFile, isFunctionDeclaration } from 'typescript/ast';
import { describe, expect, it, assert } from 'vitest';

import type { WriteReading } from '../src/compiler/cross-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { handedCallees } from '../src/compiler/write-handed-callees.ts';
import { formalsWritten } from '../src/compiler/write-handed-uses.ts';

/** Whether `read`, a function of `app.ts`, may write the first actual a call hands it, read as a module write reads it. */
function readWritten(modules: Readonly<Record<string, string>>): boolean {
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
  const fn = reading
    .parse('app.ts')
    .statements.find((one) => isFunctionDeclaration(one) && one.name?.text === 'read');
  assert.ok(fn);
  return formalsWritten(fn, handedCallees(reading, reading.files)).positions.has(0);
}

describe('callback receivers that are alternatives of the formal', () => {
  it.each([
    ['function read(rows){(rows ?? []).map(x=>x.id);} read([]);', false],
    ['function read(rows){(rows || []).forEach(x=>x.id);} read([]);', false],
    ['function read(rows){(rows || []).filter(x=>x).map(x=>x.id);} read([]);', false],
    ['function read(rows){(flag ? rows : []).filter(x=>x).map(x=>x.id);} read([]);', false],
    ['function read(rows){rows.filter(x=>true).map(x=>x.id);} read(flag ? [] : [{id:1}]);', false],
    ['function read(rows){(rows ?? []).map(x=>x.id++);} read([{id:1}]);', true],
    ['function read(rows){(rows ?? custom).map(x=>x.id);} read([]);', true],
    ['function read(rows){(rows ?? []).map(x=>x.id);} read(custom);', true],
    ['function read(rows){rows.filter(x=>true).map(x=>x.id);} read(flag ? [] : custom);', true],
    // A subclass of Array that the code shows keeps its own methods: its filtered copy is read as unknown.
    [
      'class Rows extends Array{forEach(){this.changed=true;}} function read(rows){rows.filter(x=>true).forEach(r=>r.id);} read(new Rows());',
      true,
    ],
    // The same for each copying method, a prototype written after the class, and a helper's answer.
    [
      'class Rows extends Array{forEach(){this.changed=true;}} function read(rows){rows.slice().forEach(r=>r.id);} read(new Rows());',
      true,
    ],
    [
      'class Rows extends Array{forEach(){this.changed=true;}} function read(rows){rows.map(x=>x).forEach(r=>r.id);} read(new Rows());',
      true,
    ],
    [
      'class Rows extends Array{} Rows.prototype.forEach=function(){this.changed=true;}; function read(rows){rows.filter(x=>true).forEach(r=>r.id);} read(new Rows());',
      true,
    ],
    [
      'class Rows extends Array{forEach(){this.changed=true;}} function pick(rows){return rows.filter(x=>true);} function read(rows){pick(rows).forEach(r=>r.id);} read(new Rows());',
      true,
    ],
  ] as const)('reads the receiver in %s', (source, expected) => {
    expect(readWritten({ 'app.ts': source })).toBe(expected);
  });

  it.each([
    ['flag ? entries : []', false],
    ['flag ? [] : entries', false],
    ['flag ? entries : other ? [] : [{}]', false],
    ['flag ? entries : unknownRows', true],
    ['flag ? entries : {forEach(){this.changed=true;}}', true],
    ['true ? entries : {filter(){return custom;}}', false],
  ] as const)('follows an imported array copied from %s', (actual, expected) => {
    const modules = {
      'values.ts': 'export const entries=[{id:1}];',
      'app.ts': `import { entries } from './values.ts';function read(rows){rows.filter(x=>true).map(x=>x.id);}read(${actual});`,
    };

    expect(readWritten(modules)).toBe(expected);
  });
});

describe('callback receivers that are answers of a helper', () => {
  it.each([
    [
      'function same(x){return x;} function read(rows){same(rows).forEach(r=>r.id);} read([]);',
      false,
    ],
    ['const same=(x)=>x; function read(rows){same(rows).forEach(r=>r.id);} read([]);', false],
    [
      'function same(x){return Array.isArray(x)?x:[x];} function read(rows){same(rows).map(r=>r.id);} read([]);',
      false,
    ],
    [
      'function same(x){return x;} function read(rows){const shown=same(rows);shown.map(r=>r.id);} read([]);',
      false,
    ],
    [
      'function same(x){return x;} function read(rows){same(rows).filter(r=>true).map(r=>r.id);} read([]);',
      false,
    ],
    [
      'function same(x){return x;} function read(rows){same(rows).forEach(r=>r.id++);} read([{id:1}]);',
      true,
    ],
    [
      'function same(x){return x;} function read(rows){same(rows).forEach(r=>r.id);} read(custom);',
      true,
    ],
    [
      'function same(x){x.pop();return x;} function read(rows){same(rows).forEach(r=>r.id);} read([]);',
      true,
    ],
    [
      'function same(x){return custom;} function read(rows){same(rows).forEach(r=>r.id);} read([]);',
      false,
    ],
    // A helper that only calls itself answers nothing the walk can follow, and the walk ends.
    [
      'function loop(x){return loop(x);} function read(rows){loop(rows).forEach(r=>r.id);} read([]);',
      false,
    ],
  ] as const)('reads the receiver in %s', (source, expected) => {
    expect(readWritten({ 'app.ts': source })).toBe(expected);
  });

  // A function a name holds has no call sites the compile lists, but the call it follows hands the
  // formal its argument: what the helper answers of it is what that argument is.
  it.each([
    [
      'class Rows extends Array{forEach(){this.changed=true;}} const same=(x)=>x; function read(rows){same(rows).forEach(r=>r.id);} read(new Rows());',
      true,
    ],
    [
      'const same=(x)=>x; function read(rows){same(rows).forEach(r=>r.id);} read({forEach(){this.changed=true;}});',
      true,
    ],
    [
      'class Rows extends Array{forEach(){this.changed=true;}} const same=(x)=>Array.isArray(x)?x:[x]; function read(rows){same(rows).forEach(r=>r.id);} read(new Rows());',
      true,
    ],
    [
      'class Rows extends Array{forEach(){this.changed=true;}} const same=function(x){return x.slice();}; function read(rows){same(rows).forEach(r=>r.id);} read(new Rows());',
      true,
    ],
    [
      'const rowsOf=(o)=>o.rows; function read(options){rowsOf(options).forEach(r=>r.id);} read({rows:{forEach(){this.changed=true;}}});',
      true,
    ],
    ['const same=(x)=>x; function read(rows){same(rows).forEach(r=>r.id);} read(custom);', true],
    ['const same=(x)=>x; function read(rows){same(...rows).forEach(r=>r.id);} read([]);', true],
    [
      'const same=(x)=>x; function read(rows){same(rows).forEach(r=>r.id++);} read([{id:1}]);',
      true,
    ],
    ['const same=(x)=>x; function read(rows){same(rows).forEach(r=>r.id);} read([]);', false],
    [
      'const same=(x)=>Array.isArray(x)?x:[x]; function read(rows){same(rows).map(r=>r.id);} read([]);',
      false,
    ],
    [
      'const same=(x=[])=>x; function read(rows){same().forEach(r=>r.id);} read({forEach(){this.changed=true;}});',
      false,
    ],
    [
      'const same=(x)=>x; function read(rows){same([]).forEach(r=>r.id);} read({forEach(){this.changed=true;}});',
      false,
    ],
  ] as const)('reads the formal of a helper as its argument in %s', (source, expected) => {
    expect(readWritten({ 'app.ts': source })).toBe(expected);
  });
});

describe('callback receivers that are names a pattern takes apart', () => {
  it.each([
    [
      'function read(options){const {rows}=options; rows.forEach(row=>row.id);} read({rows:[]});',
      false,
    ],
    [
      'function read(options){const {rows=[]}=options; rows.forEach(row=>row.id);} read({rows:[]});',
      false,
    ],
    [
      'function read(options){const {list:rows}=options; rows.map(row=>row.id);} read({list:[]});',
      false,
    ],
    [
      'function read(options){const {a:{rows}}=options; rows.forEach(row=>row.id);} read({a:{rows:[]}});',
      false,
    ],
    ['function read(pair){const [rows]=pair; rows.forEach(row=>row.id);} read([[]]);', false],
    [
      'function read(options){const {rows}=options; rows.filter(x=>true).map(x=>x.id);} read({rows:[]});',
      false,
    ],
    [
      'function read(options){const {rows}=options; (rows??[]).forEach(row=>row.id);} read({rows:[]});',
      false,
    ],
    [
      'const options={rows:[]}; function read(){const {rows}=options; rows.forEach(row=>row.id);} read();',
      false,
    ],
    [
      'function read(options){const {rows}=options; const {first}=options; rows.forEach(row=>row.id);} read({rows:[]});',
      false,
    ],
    [
      'function read(options){const {rows}=options; rows.forEach(row=>row.id);} read({rows:{forEach(){this.changed=true;}}});',
      true,
    ],
    [
      'class Rows extends Array{forEach(){this.changed=true;}} function read(options){const {rows}=options; rows.filter(x=>true).forEach(row=>row.id);} read({rows:new Rows()});',
      true,
    ],
    [
      'function read(options){const {rows=custom}=options; rows.forEach(row=>row.id);} read({rows:[]});',
      true,
    ],
    [
      'function read(options){const {rows={forEach(){this.changed=true;}}}=options; rows.forEach(row=>row.id);} read({rows:[]});',
      true,
    ],
    [
      'function read(options){const {a}=options; a.rows.forEach(row=>row.id);} read({a:{rows:[]}});',
      false,
    ],
    [
      'function read(options){const {a}=options; a.rows.forEach(row=>row.id);} read({a:{rows:custom}});',
      true,
    ],
    [
      'function read(options){const {rows}=options; rows.forEach(row=>row.id);} read(custom);',
      true,
    ],
    [
      'function read(options){const {rows}=options; rows.forEach(row=>row.id);} read({rows:custom});',
      true,
    ],
    [
      'function read(options){const {rows}=options; rows.forEach(row=>row.id);} read({...custom});',
      true,
    ],
    [
      'function read(options){const {rows}=options; rows.forEach(row=>row.id++);} read({rows:[{id:1}]});',
      true,
    ],
    [
      'function read(options){const {...rest}=options; rest.rows.forEach(row=>row.id);} read({rows:[]});',
      true,
    ],
    [
      'function read(options){let {rows}=options; rows.forEach(row=>row.id);} read({rows:[]});',
      true,
    ],
    [
      'function read(options){for (const {rows} of [options]) rows.forEach(row=>row.id);} read({rows:[]});',
      true,
    ],
    [
      'function read(options){const {a}=options; const {rows}=a; rows.forEach(row=>row.id);} read({a:{rows:[]}});',
      true,
    ],
    [
      'function read(options){const {rows}=options; options.rows.forEach=function(){this.changed=true;}; rows.forEach(row=>row.id);} read({rows:[]});',
      true,
    ],
  ] as const)('reads the receiver in %s', (source, expected) => {
    expect(readWritten({ 'app.ts': source })).toBe(expected);
  });

  // A name a pattern takes apart from itself, or two that take each other apart, end the walk, and
  // the formal that flows into them stays read as written.
  it.each([
    'function read(options){const {a=options}=a; a.forEach(x=>x.id);} read([]);',
    'function read(options){const {a=options}=b; const {b=options}=a; a.forEach(x=>x.id);} read([]);',
    'function read(options){const {a=options}=b; const {b}=a; a.filter(x=>x).map(x=>x.id);} read([]);',
    'function read(options){const {a=options}=a; a.filter(x=>x).map(x=>x.id);} read([]);',
  ])('ends on %s', (source) => {
    expect(readWritten({ 'app.ts': source })).toBe(true);
  });

  it.each([
    ['{rows:entries}', false],
    ['{rows:flag?entries:[]}', false],
    ['{rows:unknownRows}', true],
  ] as const)('follows an imported array handed as %s', (actual, expected) => {
    const modules = {
      'values.ts': 'export const entries=[{id:1}];',
      'app.ts': [
        "import { entries } from './values.ts';",
        'function read(options){const {rows}=options;rows.forEach(x=>x.id);}',
        `read(${actual});`,
      ].join(''),
    };

    expect(readWritten(modules)).toBe(expected);
  });
});
