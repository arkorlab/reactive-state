import { describe, expect, it } from 'vitest';

import { nativeBindInSight, prepareNativeBind } from '../src/compiler/native-bind-sight.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native bind in the modules in sight', () => {
  it('retains an exclusion when a later program shares an excluded module', () => {
    using api = openTypeScript();
    using open = parseModule(api, 'open.ts', 'export const host = globalThis;');
    using shared = parseModule(api, 'shared.ts', 'export const label = "shared";');
    using added = parseModule(api, 'added.ts', 'export const label = "added";');
    const sources = new Map([
      ['added.ts', added.sourceFile],
      ['open.ts', open.sourceFile],
      ['shared.ts', shared.sourceFile],
    ]);
    const parse = (file: string) => sources.get(file)!;

    prepareNativeBind(['shared.ts'], parse);

    expect(nativeBindInSight(shared.sourceFile)).toBe(true);

    prepareNativeBind(['open.ts', 'shared.ts'], parse);

    expect(nativeBindInSight(shared.sourceFile)).toBe(false);

    prepareNativeBind(['shared.ts', 'added.ts'], parse);

    expect(nativeBindInSight(added.sourceFile)).toBe(false);
  });

  it.each([
    {
      source:
        "import {createRequire} from 'node:module'; const vm = createRequire(import.meta.url)('node:vm'); export const inspect = vm.isContext;",
      closed: false,
    },
    {
      source:
        "import {createRequire as make} from 'module'; const load = make(import.meta.url); const other = load; export const api = other('vm');",
      closed: false,
    },
    {
      source:
        "import * as modules from 'node:module'; const load = modules.createRequire(import.meta.url); export const api = load('node:inspector');",
      closed: false,
    },
    {
      source: "const vm = require('node:vm'); export const inspect = vm.isContext;",
      closed: false,
    },
    { source: "const load = require; export const api = load('node:repl');", closed: false },
    { source: "import {createRequire} from 'node:module'; export const value = 1;", closed: true },
    {
      source:
        "import {createRequire} from 'node:module'; const load=createRequire(import.meta.url); export const basename=load('node:path').basename;",
      closed: true,
    },
    {
      source:
        "import {createRequire} from './helpers'; const load = createRequire('sample'); export const value = load('node:vm');",
      closed: true,
    },
    {
      source:
        "import type {createRequire} from 'node:module'; export type Factory = typeof createRequire;",
      closed: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; function sample(createRequire) { return createRequire('sample')('node:vm'); }",
      closed: true,
    },
    { source: "function sample(require) { return require('node:vm'); }", closed: true },
    { source: "import vm from 'node:vm'; vm.runInThisContext('1 + 1');", closed: false },
    { source: "import * as context from 'vm'; context.runInContext('1 + 1', {});", closed: false },
    {
      source: "import { runInContext as evaluate } from 'node:vm'; evaluate('1 + 1', {});",
      closed: false,
    },
    { source: "import { Session } from 'node:inspector/promises'; new Session();", closed: false },
    { source: "import inspector from 'inspector'; inspector.open();", closed: false },
    { source: "import { start } from 'node:repl'; start();", closed: false },
    { source: "import { runInContext } from './reader'; runInContext('1 + 1');", closed: true },
    { source: "import type { Context } from 'node:vm'; type T = Context;", closed: true },
    {
      source:
        "import { runInContext } from 'node:vm'; function read(runInContext) { return runInContext(1); }",
      closed: true,
    },
    { source: "export type { Context } from 'node:vm';", closed: true },
    { source: 'Function.prototype.bind = f;', closed: false },
    { source: 'Object.setPrototypeOf(x, y);', closed: false },
    { source: 'Reflect.set(t, key, value);', closed: false },
    { source: 'Object.assign(t, src);', closed: false },
    { source: 'const held = globalThis; sink(held);', closed: false },
    { source: 'Function.prototype.toString.call(f);', closed: true },
    { source: 'const value = { __proto__: null };', closed: true },
    { source: 'Object.assign({}, { a: 1 });', closed: true },
    { source: 'typeof Function;', closed: true },
    { source: 'export const held = globalThis;', closed: false },
    { source: 'const held = globalThis; export { held };', closed: false },
    { source: 'const held = globalThis; export { held as host };', closed: false },
    { source: 'const held = globalThis; export type { held };', closed: true },
    { source: 'const held = globalThis; export { type held };', closed: true },
    { source: 'const held = globalThis; export { held } from "./other";', closed: true },
    {
      source:
        'const held = "sample"; export { held }; function local() { const held = globalThis; }',
      closed: true,
    },
    {
      source:
        'const held = "sample"; export { held }; for (const held = globalThis; false;) { void typeof held.Math; }',
      closed: true,
    },
  ])('determines native bind availability for $source', ({ closed, source }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'module.ts', source);
    prepareNativeBind(['module.ts'], () => parsed.sourceFile);

    expect(nativeBindInSight(parsed.sourceFile)).toBe(closed);
  });
});
