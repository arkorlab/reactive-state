import { isCallExpression, isExpressionStatement, isFunctionDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { elementContext } from '../src/compiler/write-call-returns.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';
import { heldBySetComposition } from '../src/compiler/write-set-composition-origins.ts';

describe('imported values held by selected native results', () => {
  it.each([
    [
      'const h={buffer:new ArrayBuffer(8),other:original}; new Uint8Array(h.buffer).buffer.metadata',
      false,
    ],
    [
      "Object.assign({}, 0, {['__proto__']:{['__proto__']:{item:{}},item:original}}).__proto__.item",
      false,
    ],
    [
      "Object.assign({}, {['__proto__']:1}, {['__proto__']:{['__proto__']:{item:{}},item:original}}).__proto__.item",
      false,
    ],
    ['new Uint8Array(original.buffer).buffer.metadata', true],
    ['new DataView(original.buffer).buffer.metadata.details', true],
    ['const saved = original.buffer; new Uint8Array(saved).buffer.metadata', true],
    ["new Uint16Array(original.buffer).buffer['byteLength']", false],
    ['new Uint16Array(new ArrayBuffer(8)).buffer.metadata', false],
    ['new Uint8Array(original.buffer).byteLength', false],
    ['new Uint8Array(original.buffer).buffer.byteLength', false],
    ['new DataView(original.buffer).buffer.resizable', false],
    ['new Uint16Array(original.buffer).buffer.maxByteLength', false],
    [
      "Object.assign({}, {['__proto__']:null}, {['__proto__']:{['__proto__']:{},item:original}}).__proto__.item",
      true,
    ],
    [
      "Object.assign({}, {['__proto__']:null}, {['__proto__']:{['__proto__']:{item:original},item:{}}}).__proto__.item",
      false,
    ],
    [
      "Object.assign({}, {['__proto__']:{['__proto__']:{}}}, {['__proto__']:{['__proto__']:{},item:original}}).__proto__.item",
      true,
    ],
    [
      "Object.assign({}, {['__proto__']:{}}, {['__proto__']:{['__proto__']:{item:{}},item:original}}).__proto__.item",
      false,
    ],
    [
      "Object.assign({}, unknown, {['__proto__']:{['__proto__']:{},item:original}}).__proto__.item",
      true,
    ],
    [
      "Object.assign({}, { unrelated:null }, {['__proto__']:{['__proto__']:{item:{}},item:original}}).__proto__.item",
      false,
    ],
    ["Object.assign({}, {['__proto__']: {item:original}}).__proto__.item", true],
    [
      "Object.assign({}, {['__proto__']: {['__proto__']: {item:{}},item:original}}).__proto__.item",
      false,
    ],
    [
      "Object.assign(Object.create(null), {['__proto__']: {['__proto__']: {item:{}},item:original}}).__proto__.item",
      true,
    ],
    ['Object.create(null,{get item(){return {value:original}},set item(value){}}).item', true],
    ['Object.create(null,{set item(value){},get item(){return {value:original}}}).item', true],
    [
      'Object.create(null,{get item(){return {value:original}},item:{value:{}},set item(value){}}).item',
      false,
    ],
    [
      'Object.create(null,{get item(){return {value:original}},...{item:{value:{}}},set item(value){}}).item',
      false,
    ],
    ['Object.create(null,{item:{get value(){return original},set value(v){}}}).item', true],
    ['await Promise.resolve(0).then(...[undefined,()=>original] as const)', false],
    ['await Promise.reject(0).then(...[()=>original,()=>({})] as const)', false],
    ['await Promise.resolve(0).catch(()=>original)', false],
    ['await Promise.resolve(read()).then(undefined,()=>original)', true],
    ['await Promise.resolve(original).then(...extra,value=>value)', true],
    ['await Promise.reject(original).then(...extra,value=>value)', true],
    ['await Promise.resolve({item:original}).then(...extra,value=>value.item)', true],
    ['await Promise.resolve(original).then(()=>({}),()=>({}),...extra,value=>value)', false],
    ['Object.create(null, { ...{ item: { value: original } }, item: { value: {} } }).item', false],
    ['Object.create(null, { item: { value: original }, ...{ item: { value: {} } } }).item', false],
    ['Object.create(null, { ...{ item: { value: {} } }, item: { value: original } }).item', true],
    ['Object.create(null, { item: { ...{ value: original }, value: {} } }).item', false],
    ['Object.create(null, { item: { value: original, ...opaque } }).item', true],
    [
      'Object.defineProperty({ source: original }, "item", { get() { return this.source } }).item',
      true,
    ],
    [
      'Object.defineProperties({ source: original }, { item: { get() { return this.source } } }).item',
      true,
    ],
    ['Object.defineProperty({ source: original }, "item", { get() { return {} } }).item', false],
    ['Object.defineProperty({ source: original }, "item", { get: () => this.source }).item', false],
    ['Object.create(...args, { item: { value: original } }).item', true],
    ['Object.create(null, { item: { value: original } }).item', true],
    ['Array(original)', true],
    ['new Array({}, original)', true],
    ['Array(2)[0]', false],
    ['new Uint8Array(original.buffer).buffer', true],
    ['new DataView(original.buffer).buffer', true],
    ['new Uint8Array(original.buffer)[0]', false],
    ['new Uint8Array(original.buffer).length', false],
    ['(await Promise.resolve(Promise.all([original])))[0]', true],
    ['(await Promise.resolve(Promise.all([{}, original])))[0]', false],
    [
      'await Promise.resolve({ then(ok, fail) { fail({ then(next) { next(original) } }) } }).then(x => x)',
      false,
    ],
    [
      'const p = Promise.withResolvers(); p.resolve({}); await p.promise.then(...[() => original])',
      true,
    ],
    ['await Promise.resolve({}).then(...[() => original])', true],
    [
      'const base = { x: original }; const item = Object.setPrototypeOf({ x: {} }, base); !item.x; item.x',
      false,
    ],
    [
      'const base = { x: original }; const item = Object.setPrototypeOf({ x: {} }, base); [item.x] = replacements; item.x',
      true,
    ],
    [
      'const base = { x: original }; const item = Object.setPrototypeOf({ x: {} }, base); for (item.x of replacements) {} item.x',
      true,
    ],
    ['Object.create(...args, { item: { field: original } }).item.field', true],
    ['Object.create(...args, {}, {}, { item: { value: original } }).item', false],
    [
      'const p = Promise.withResolvers(); p.resolve({}); await p.promise.then(...opaque, () => original)',
      true,
    ],
    ['await Promise.resolve({}).then(...opaque, () => original)', true],
    ['await Promise.resolve({}).then(() => ({}), () => ({}), ...[() => original])', false],
    ['const list = Promise.all([{}, original]); (await Promise.resolve(list))[1]', true],
    [
      'const resolve = Promise.resolve.bind(Promise); (await resolve(Promise.all([original])))[0]',
      true,
    ],
    [
      'const set = new Set([original]); set.values = () => [].values(); Array.from(set.values())[0]',
      false,
    ],
    [
      'Set.prototype.values = () => [].values(); Array.from(new Set([original]).values())[0]',
      false,
    ],
    [
      "Object.assign({}, { ['__proto__']: {['__proto__']: { item: original }, item: {} } }).__proto__.item",
      true,
    ],
    [
      "Object.assign({}, { ['__proto__']: {['__proto__']: { item: original }} }).__proto__.__proto__.item",
      false,
    ],
    ['await Promise.resolve(Promise.resolve(Promise.all([original]))).then(rows => rows[0])', true],
    [
      'Object.defineProperties({}, { source: {value: original}, item: { get() { return this.source } } }).item',
      true,
    ],
    [
      'Object.defineProperties({}, { other: {value: original}, item: { get() { return this.source } } }).item',
      false,
    ],
  ] as const)('checks %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'result.ts', `import { original } from './data'; ${code};`);
    const result = parsed.sourceFile.statements.at(-1);
    assert(result !== undefined && isExpressionStatement(result));
    const retained = heldByValue(result.expression, []);

    expect(retained.some(({ imported }) => imported.name === 'original')).toBe(expected);
  });

  it.each([
    ['new Set([original]).values()', true],
    ['const set = new Set([original]); set.values = () => [].values(); set.values()', false],
    ['Set.prototype.values = () => [].values(); new Set([original]).values()', false],
    ['new Set([original]).union(new Set()).keys()', true],
    ['Set.prototype.keys = () => [].keys(); new Set([original]).union(new Set()).keys()', false],
    ['const bag = { values() { return [] } }; bag.values()', false],
  ] as const)('reads the entries from %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'entries.ts',
      `const original = {}; function read() { ${code}; }`,
    );
    const fn = parsed.sourceFile.statements.at(-1);
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const result = fn.body?.statements.at(-1);
    assert(result !== undefined && isExpressionStatement(result));
    assert(isCallExpression(result.expression));
    const retained =
      heldBySetComposition(result.expression, [], elementContext(new Map(), true), (value) => {
        return value.getText() === 'original'
          ? [{ imported: { name: 'original', specifier: './data' }, path: [] }]
          : [];
      }) ?? [];

    expect(retained.some(({ imported }) => imported.name === 'original')).toBe(expected);
  });
});
