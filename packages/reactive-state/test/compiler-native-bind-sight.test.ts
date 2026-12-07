import { isExpressionStatement } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { nativeBindInSight, prepareNativeBind } from '../src/compiler/native-bind-sight.ts';
import { loadsRuntimeModule } from '../src/compiler/native-prototype-globals.ts';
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
        "import {createRequire} from 'node:module'; const tools={make:createRequire}; const read=tools.make(import.meta.url); read(name);",
      closed: false,
    },
    {
      source:
        "import {createRequire} from './local'; const tools={make:createRequire}; const read=tools.make(import.meta.url); read('node:path');",
      closed: true,
    },
    {
      source:
        "import host from 'node:process'; export const inspect = host.getBuiltinModule('vm').isContext;",
      closed: false,
    },
    {
      source:
        "import * as host from 'node:process'; const processAlias = host; export const vm = processAlias['getBuiltinModule']('node:vm');",
      closed: false,
    },
    {
      source:
        "import { getBuiltinModule as builtin } from 'process'; export const inspect = builtin('node:vm').isContext;",
      closed: false,
    },
    {
      source:
        "import host from 'node:process'; const { getBuiltinModule: builtin } = host; export const inspect = builtin('vm').isContext;",
      closed: false,
    },
    {
      source: "import host from 'node:process'; export const held = host.getBuiltinModule;",
      closed: false,
    },
    {
      source:
        "import { getBuiltinModule as builtin } from 'node:process'; export const name = 'sample';",
      closed: true,
    },
    {
      source:
        "import host from 'node:process'; export const cwd = host.cwd(); export const env = host.env;",
      closed: true,
    },
    {
      source:
        "import host from 'node:process'; export const available = typeof host.getBuiltinModule;",
      closed: true,
    },
    {
      source:
        "import host from 'node:process'; export function sample(host) { return host.getBuiltinModule('vm'); }",
      closed: true,
    },
    {
      source: "import host from './process'; export const value = host.getBuiltinModule('vm');",
      closed: true,
    },
    {
      source:
        "import type { getBuiltinModule } from 'node:process'; export type Loader = typeof getBuiltinModule;",
      closed: true,
    },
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
    {
      source:
        "import {createRequire} from 'node:module'; let load=createRequire(import.meta.url); load(specifier);",
      closed: false,
    },
    {
      source:
        "import {createRequire} from 'node:module'; let load; load=createRequire(import.meta.url); const saved=load; saved(specifier);",
      closed: false,
    },
    {
      source:
        "import {createRequire} from 'node:module'; let load=local; if (useNode) load=createRequire(import.meta.url); load(specifier);",
      closed: false,
    },
    {
      source:
        "import {createRequire} from 'node:module'; let load=createRequire(import.meta.url); load=local; load(specifier);",
      closed: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; let load=createRequire(import.meta.url); load('node:path');",
      closed: true,
    },
    {
      source:
        "import {createRequire} from './local'; let load=createRequire(import.meta.url); load(specifier);",
      closed: true,
    },
    {
      source:
        "import {createRequire as native} from 'node:module'; let load=native(import.meta.url); function f(load){return load(specifier)}; load('node:path');",
      closed: true,
    },
  ])('determines native bind availability for $source', ({ closed, source }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'module.ts', source);
    prepareNativeBind(['module.ts'], () => parsed.sourceFile);

    expect(nativeBindInSight(parsed.sourceFile)).toBe(closed);
  });

  it.each([
    {
      source:
        "import {createRequire} from 'node:module'; ({make:createRequire}).make(import.meta.url)('node:vm');",
      runtime: true,
    },
    {
      source:
        "import {createRequire as make} from 'node:module'; const tools={make}; const read=tools.make(import.meta.url); read(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire} from 'module'; const tools={nested:{make:createRequire}}; const key='make'; tools.nested[key](import.meta.url)(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const {make:factory}={make:createRequire}; factory(import.meta.url)(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const tools={make:localFactory}; tools.make=createRequire; tools.make(import.meta.url)(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const tools={make:createRequire}; tools.make=localFactory; tools.make(import.meta.url)(name);",
      runtime: false,
    },
    {
      source:
        "import {createRequire} from 'node:module'; ({make(){ return local },other:createRequire}).make(import.meta.url)(name);",
      runtime: false,
    },
    {
      source:
        "import {createRequire} from 'node:module'; ({make:createRequire}).make(import.meta.url)('node:path');",
      runtime: false,
    },
    {
      source:
        "import {createRequire} from './local'; ({make:createRequire}).make(import.meta.url)(name);",
      runtime: false,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const tools={make:local}; function f(createRequire){return ({make:createRequire}).make('x')(name)}; tools.make('x')(name);",
      runtime: false,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const factory=createRequire; const read=factory(import.meta.url); read(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire as create} from 'module'; let factory=create; const alias=factory; let read=alias(import.meta.url); read(name);",
      runtime: true,
    },
    {
      source:
        "import * as modules from 'node:module'; const {createRequire:factory}=modules; const read=factory(import.meta.url); read(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const factory=createRequire; const read=factory(import.meta.url); read('node:path');",
      runtime: false,
    },
    {
      source:
        "import {createRequire} from './local';const factory=createRequire;const read=factory(import.meta.url);read(name);",
      runtime: false,
    },
    {
      source: "let left=right; let right=left; const read=left('sample');read(name);",
      runtime: false,
    },
    {
      source:
        "import * as modules from 'node:module'; const read = (useNode ? modules : local).createRequire(import.meta.url); read(name);",
      runtime: true,
    },
    {
      source:
        "import * as modules from 'node:module'; let receiver=local; if (useNode) receiver=modules; const key='createRequire'; const factory=receiver[key]; const read=factory(import.meta.url); read(name);",
      runtime: true,
    },
    {
      source:
        "import * as modules from 'node:module'; import * as local from './loader'; const read=(flag ? local : fallback).createRequire(import.meta.url); read(name);",
      runtime: false,
    },
    {
      source:
        "import * as modules from 'node:module'; const read=(flag ? modules : local).other(import.meta.url); read(name);",
      runtime: false,
    },
    {
      source:
        "import * as modules from 'node:module'; let receiver=modules; receiver=local; const read=receiver.createRequire(import.meta.url); read(name);",
      runtime: false,
    },
    {
      source:
        "import * as modules from 'node:module'; const read=(flag ? modules : local).createRequire(import.meta.url); read('node:path');",
      runtime: false,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const tools=pick ? {make:createRequire} : {make:local}; tools.make(import.meta.url)(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const tools=pick ? {make:local} : {other:createRequire}; tools.make(import.meta.url)(name);",
      runtime: false,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const tools={...{make:createRequire}}; tools.make(import.meta.url)(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const bag={read:createRequire(import.meta.url)}; bag.read(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const tools={make:createRequire}; const saved=tools.make; tools.make=localFactory; saved(import.meta.url)(name);",
      runtime: true,
    },
    {
      source:
        "import {createRequire} from 'node:module'; const tools={make:localFactory}; const saved=tools.make; tools.make=createRequire; saved(import.meta.url)(name);",
      runtime: false,
    },
  ])('reads the factory and specifier at the loader call in $source', ({ source, runtime }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'module.ts', source);
    const last = parsed.sourceFile.statements.at(-1);

    expect(
      last !== undefined && isExpressionStatement(last) && loadsRuntimeModule(last.expression),
    ).toBe(runtime);
  });
});
