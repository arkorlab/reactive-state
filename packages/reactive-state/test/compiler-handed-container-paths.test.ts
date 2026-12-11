import { type Expression, isCallExpression, isExpressionStatement } from 'typescript/ast';
import { describe, expect, it, assert } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { type HandedCallees, handedCallees } from '../src/compiler/write-handed-callees.ts';
import { answeredPath } from '../src/compiler/write-handed-copies.ts';
import { SPREAD_KEY } from '../src/compiler/write-handed-keys.ts';
import { isFresh } from '../src/compiler/write-handed-mapped-fresh.ts';
import { mappedPath } from '../src/compiler/write-handed-mapped.ts';
import { formalsWritten } from '../src/compiler/write-handed-uses.ts';
import { diverges } from '../src/compiler/write-handed-wildcards.ts';

/** Read a source expression with the same lexical and native-call resolvers as a module write. */
function inspect<T>(source: string, read: (value: Expression, callees: HandedCallees) => T): T {
  using api = openTypeScript();
  using parsed = parseModule(api, 'container-paths.ts', source);
  const file = parsed.sourceFile;
  const at = file.statements.at(-1);
  assert.ok(at !== undefined && isExpressionStatement(at));
  const callees = handedCallees(
    {
      parse: () => file,
      targetOf: () => {
        /* This fixture contains one module without imports. */
      },
      commits: () => false,
    },
    [file.fileName],
  );
  return read(at.expression, callees);
}

describe('paths through mapped container elements', () => {
  it.each([
    ['item => ({ ...{} })', [], undefined],
    ['item => [...[]]', [], undefined],
    ['item => ({ ...{ empty: {} } })', [], undefined],
    ['item => [...[{}]]', [], undefined],
    ['item => ({ ...{ retained: item } })', [], ['retained']],
    ['item => ({ ...unknown })', [], []],
    ['item => item.child', [], []],
    ['item => item.child', ['child'], []],
    ['item => item.child', ['other'], undefined],
    ['item => item', [], []],
  ] as const)('maps %s at %j', (mapper, path, expected) => {
    expect(inspect(mapper, (value, callees) => mappedPath(value, path, callees))).toStrictEqual(
      expected,
    );
  });

  it.each([
    ['Array.from([item], value => value.child)[0].label = 1;', true],
    ['Array.from([item], value => value.child)[0] = {};', false],
    ['Array.from([{ own: item }], value => value.child)[0].label = 1;', false],
    ['const set = new Set(); set.add({}, item); for (const value of set) value.label = 1;', false],
    ['const map = new Map(); map.set(0, {}, item); map.get(0).label = 1;', false],
    ['const array = [{}]; array.fill({}, 0, 1, item); array[0].label = 1;', false],
    ['const map = new Map(); map.set(0, item); map.get(0).label = 1;', true],
    ['const array = []; array.push({}, item); array[1].label = 1;', true],
    ['const array = []; array.splice(0, 0, item); array[0].label = 1;', true],
    ["Object.fromEntries([['size',item]]).size.count++;", true],
    ["Object.fromEntries([['pop',item]]).pop.count++;", true],
    ["Object.fromEntries([['sort',{field:item}]]).sort.field.count++;", true],
    ["Object.groupBy([item],()=> 'size').size[0].count++;", true],
    ["Object.groupBy([item],()=> 'pop').pop[0].count++;", true],
    ["Object.groupBy([item],()=> 'size').size.length++;", false],
    ['Object.fromEntries([[item,{}]]).size.count++;', false],
    ['const rows=Object.values({row:item});rows.pop.count++;', false],
    ['const bag = { [key]: item }; bag.size.count++;', true],
    ['const key="entry"; const bag={[key]:item};bag.entry.count++;', true],
    ['const key="entry",alias=key; const bag={[alias]:item};bag[alias].count++;', true],
    ['const key="entry"; const bag={[key]:item};bag.other.count++;', false],
    ['const key="entry"; const bag={[key]:item,entry:{}};bag.entry.count++;', false],
    ['const key="entry"; const bag={entry:{},[key]:item};bag.entry.count++;', true],
    [
      'const defaults={enabled:true};function make(){return {constructor(){},...defaults};}make().constructor(item);',
      false,
    ],
    [
      'const defaults={constructor(x){x.changed=true;}};function make(){return {constructor(){},...defaults};}make().constructor(item);',
      true,
    ],
    [
      'const defaults={enabled:true};function make(){return {toString(){},...defaults};}make().toString(item);',
      false,
    ],
    ['const bag={...item,__proto__:null};bag.__proto__.count++;', true],
    ['const bag={...item,["__proto__"]:{count:0}};bag.__proto__.count++;', false],
    ['const __proto__={count:0};const bag={...item,__proto__};bag.__proto__.count++;', false],
    [
      'const defaults={enabled:true};function choose(flag){if(flag)return {constructor(){return {count:0}}};return {...defaults};}choose(flag).constructor(item).count++;',
      true,
    ],
    [
      'const defaults={constructor(){return {count:0}}};function choose(flag){if(flag)return {constructor(){return {count:0}}};return {...defaults};}choose(flag).constructor(item).count++;',
      false,
    ],
    ['const bag = { [key]: item }; bag.sort.count++;', true],
    ['const bag = { [key]: item, size: {count:0} }; bag.size.count++;', false],
    ['const bag = { size: {count:0}, [key]: item }; bag.size.count++;', true],
    ['const bag = { [key]: item, size: {count:0} }; bag.other.count++;', true],
    ['const bag = { [key]: item, size: {count:0} }; const holder=bag; holder.size.count++;', false],
    ['const bag = { [key]: item, size: {count:0} }; bag[name].count++;', true],
    ['const bag = { [key]: item, size: {inner:item} }; bag.size.inner.count++;', true],
    ['const bag = { size: item }; bag.sort.count++;', false],
    ['const bag = { value: item }; bag.value.count++;', true],
    ['Array.from({ 0: {}, "01": item, length: 1 })[0].label = 1;', false],
    ['Array.from({ 0: {}, 1: item, length: 1 })[0].label = 1;', false],
    ['Array.from({ 0: item, length: 1 })[0].label = 1;', true],
    ['Array.from({ 0: {}, "01": item, length: 1 }, x=>x)[0].label = 1;', false],
    ['Array.from({ "01": item, *[Symbol.iterator](){yield this["01"];} })[0].label = 1;', true],
  ] as const)('tracks writes to the actual when %s', (body, written) => {
    expect(
      inspect(`item => { ${body} }`, (value, callees) =>
        formalsWritten(value, callees).positions.has(0),
      ),
    ).toBe(written);
  });

  it.each([
    ['0', '0'],
    ['2', '2'],
    ['4294967294', '4294967294'],
    ['01', undefined],
    ['4294967295', undefined],
    ['9007199254740991', undefined],
    ['0.5', undefined],
    ['-1', undefined],
  ] as const)('recognizes the Array.from element index %s', (key, expected) => {
    const path = inspect('Array.from(source);', (value, callees) => {
      assert.ok(isCallExpression(value));
      const first = value.arguments[0];
      assert.ok(first);
      return answeredPath(value, first, [key], callees);
    });

    expect(path).toStrictEqual([expected]);
  });

  it.each([
    ['new Date()', true],
    ['new Number(1)', true],
    ['new Intl.NumberFormat()', true],
    ['new JSON.parse("{}")', false],
    ['new BigInt(1)', false],
    ['new Object.keys({})', false],
    ['new Date.UTC(2020, 0)', false],
    ['new Intl.getCanonicalLocales()', false],
    ['JSON.parse("{}")', true],
  ] as const)('recognizes whether %s constructs or calls a fresh native', (source, expected) => {
    expect(inspect(source, isFresh)).toBe(expected);
  });

  it.each(['pop', 'reverse', 'sort', 'shift', 'clear', 'delete', 'size'])(
    'distinguishes the holder member %s from its unnamed elements',
    (name) => {
      expect([
        diverges([undefined], name),
        diverges([SPREAD_KEY], name),
        diverges([name], name),
      ]).toStrictEqual([true, false, false]);
    },
  );
});
