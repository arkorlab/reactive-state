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

// A helper that hands itself a part of its own formal, through a name a pattern takes apart, is on
// a cycle: the walk of what the formal may hold ends there, read as written, instead of following
// the members for ever (`RangeError: Maximum call stack size exceeded`).
describe('callback receivers a pattern takes from a formal the helper hands itself again', () => {
  it.each([
    'function read(tree){const {left}=tree; left.forEach(x=>x.id); read(left);} read({left:[]});',
    'function read(tree){const {left}=tree; left.items.forEach(x=>x.id); read(left);} read(root);',
    'function read(tree){const {left}=tree; left.items.forEach(x=>x.id); read(left);} read({left:{items:[]}});',
    'function read(list){const {next:tail}=list; tail.forEach(x=>x.id); read(tail);} read({next:[]});',
    'function read(pair){const [head]=pair; head.forEach(x=>x.id); read(head);} read([[]]);',
    'function read(t){const {l}=t; l.forEach(x=>x.id); other(l);} function other(t){const {r}=t; r.forEach(x=>x.id); read(r);} read(root);',
    'function read(tree){const {left,right}=tree; left.forEach(x=>x.id); right.forEach(x=>x.id); read(left); read(right);} read({left:[],right:[]});',
    'function read(tree){const {left}=tree; const {left:again}=left; again.forEach(x=>x.id); read(left);} read(root);',
    'function read(tree){const {left}=tree; left.forEach(x=>x.id); read(tree.left);} read(root);',
    // A write the callback makes is written whether or not the walk ends.
    'function read(tree){const {left}=tree; left.forEach(x=>x.id++); read(left);} read(root);',
  ])('reads the receiver in %s as written', (source) => {
    expect(readWritten(source)).toBe(true);
  });
});
