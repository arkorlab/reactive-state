import path from 'node:path';

import { type SourceFile, isFunctionDeclaration } from 'typescript/ast';
import { describe, expect, it, assert } from 'vitest';

import type { WriteReading } from '../src/compiler/cross-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { handedCallees } from '../src/compiler/write-handed-callees.ts';
import { formalsWritten } from '../src/compiler/write-handed-uses.ts';

/** Whether `read`, a function of `app.ts`, may write the first actual a call hands it, read as a module write reads it. */
function readWritten(source: string): boolean {
  using api = openTypeScript();
  using resources = new DisposableStack();
  const files = new Map<string, SourceFile>([
    [path.resolve('app.ts'), resources.use(parseModule(api, 'app.ts', source)).sourceFile],
  ]);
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

// An exported function has no call sites the compile lists, so its formal is unbound and its
// methods are the language's: reading a member of it through a name a pattern binds is as
// read-only as `options.rows.forEach(...)`, which the compile already answers as unwritten.
describe('callback receivers a pattern takes from an unbound formal', () => {
  it.each([
    // The direct form, which already holds.
    ['export function read(options){options.rows.forEach(row=>row.id);}', false],
    ['export function read(options){const {rows}=options; rows.forEach(row=>row.id);}', false],
    ['export function read(options){const {rows:list}=options; list.forEach(row=>row.id);}', false],
    ['export function read(options){const {rows=[]}=options; rows.forEach(row=>row.id);}', false],
    ['export function read(options){const {a:{rows}}=options; rows.forEach(row=>row.id);}', false],
    ['export function read(options){const [rows]=options; rows.forEach(row=>row.id);}', false],
    [
      'export function read(options){const {rows}=options; rows.filter(x=>true).map(x=>x.id);}',
      false,
    ],
    [
      'export function read(options){const {rows}=options; (rows ?? []).forEach(row=>row.id);}',
      false,
    ],
    // A pattern off a member of the formal, and off a name that holds it.
    [
      'export function read(options){const {rows}=options.inner; rows.forEach(row=>row.id);}',
      false,
    ],
    [
      'export function read(options){const copy=options; const {rows}=copy; rows.forEach(row=>row.id);}',
      false,
    ],
    // The copy walk reads such a name as the language's array too.
    [
      'export function read(options){const {rows}=options; rows.filter(x=>true).forEach(x=>x.id);}',
      false,
    ],
    ['export function read(options){const {rows}=options; rows.slice().map(x=>x.id);}', false],
    [
      'export function read(options){const copy=options; const {rows}=copy; rows.filter(x=>true).map(x=>x.id);}',
      false,
    ],
    // A write the callback makes, or a replaced method, stays written.
    ['export function read(options){const {rows}=options; rows.forEach(row=>row.id++);}', true],
    ['export function read(options){const {rows}=options; rows.pop();}', true],
    [
      'export function read(options){const {rows}=options; rows.forEach=custom; rows.forEach(row=>row.id);}',
      true,
    ],
    [
      'export function read(options){options.rows.forEach=custom; const {rows}=options; rows.forEach(row=>row.id);}',
      true,
    ],
    [
      'export function read(options){const {rows}=options; rows.forEach(row=>row.id);} Array.prototype.forEach=function(){this.changed=true;};',
      true,
    ],
    [
      'export function read(options){const {rows}=options; rows.filter(x=>true).map(x=>x.id++);}',
      true,
    ],
    [
      'export function read(options){const {rows}=options; rows.filter(x=>true).map(x=>x.id);} Array.prototype.map=function(){this.changed=true;};',
      true,
    ],
    // A rest, a key the compile cannot read, a `let` and a loop head are unknown receivers.
    ['export function read(options){const {...rest}=options; rest.forEach(row=>row.id);}', true],
    ['export function read(options){const {[key]:rows}=options; rows.forEach(row=>row.id);}', true],
    ['export function read(options){let {rows}=options; rows.forEach(row=>row.id);}', true],
  ] as const)('reads the receiver in %s', (source, expected) => {
    expect(readWritten(source)).toBe(expected);
  });
});
