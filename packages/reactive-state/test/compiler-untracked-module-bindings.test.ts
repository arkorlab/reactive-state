import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { untrackedIn } from '../src/compiler/reach.ts';
import { parseModule } from '../src/compiler/typescript.ts';

/** Runtime bindings and erased declaration names are distinct from environment reads. */
const CASES = [
  {
    what: 'a runtime import assignment',
    code: "import readName = require('./viewer-name'); export function read() { return readName(); }",
    input: undefined,
  },
  {
    what: 'a runtime import shadowing a global',
    code: "import fetch = require('./known-fetch'); export function read() { return fetch('fixed'); }",
    input: undefined,
  },
  {
    what: 'an erased import assignment',
    code: "import type Helper = require('./types'); export function read() { return 'fixed'; }",
    input: undefined,
  },
  {
    what: 'a type-only namespace declaration',
    code: 'export namespace Shapes { export interface Card { title: string } } export function read(card: Shapes.Card) { return card.title; }',
    input: undefined,
  },
  {
    what: 'an ambient namespace and its heritage',
    code: "declare namespace Types { class Data extends File {} } new File([], 'x', { lastModified: 0 });",
    input: undefined,
  },
  {
    what: 'an internal alias initializer',
    code: 'import value = globalThis.process; export function read() { return value.env; }',
    input: 'globalThis',
  },
  {
    what: 'a declared environment input',
    code: 'declare const futureFlag: string; export function read() { return typeof futureFlag; }',
    input: 'futureFlag',
  },
  {
    what: 'a type import that does not shadow a runtime global',
    code: "import type fetch = require('./types'); export function read() { return fetch('fixed'); }",
    input: 'fetch',
  },
  {
    what: 'an erased namespace that supplies no runtime value',
    code: 'namespace Shapes { export interface Card { title: string } } export function read() { return typeof Shapes; }',
    input: 'Shapes',
  },
  {
    what: 'an input in a runtime namespace body',
    code: 'namespace Model { export const value = Math.random(); }',
    input: 'Math.random',
  },
  {
    what: 'a genuinely free File options input',
    code: "new File([], 'x', { ...unknown, lastModified: 0 }).lastModified;",
    input: 'unknown',
  },
  {
    what: 'a parameter supplying overwritten File options',
    code: "function read(unknown: FilePropertyBag) { return new File([], 'x', { ...unknown, lastModified: 0 }).lastModified; }",
    input: undefined,
  },
] as const;

describe('module declarations in untracked render reads', () => {
  it.each(CASES)('classifies $what', ({ code, input }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'module-bindings.ts', code);

    expect(untrackedIn([parsed.sourceFile])).toBe(input);
  });
});
