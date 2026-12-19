import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What a row of caller input that a hook serializes gives. */
interface SerializedRow {
  readonly value: string;
  /** Whether the caller hands a factory of the value, which the hook calls. */
  readonly factory?: boolean;
  /** What the hook serializes, in place of the value. */
  readonly data?: string;
  /** The replacer the hook hands `JSON.stringify`. */
  readonly replacer?: string;
  readonly shared: boolean;
  /** Whether the route's reason names the callback the compile cannot verify. */
  readonly opaque?: boolean;
}

describe('callbacks passed to built-ins during native state initialization', () => {
  const { apps, compile } = compilerApplications();
  const changingJson = '{toString() {return Date.now() % 2 ? "null" : "0";}}';
  const changingNumber = '{valueOf() {return Date.now() % 2;}}';
  const changingText = '{toString() {return String(Date.now() % 2);}}';

  it.each([
    { input: changingText, expression: '"".concat(value) === "0" ? null : 1', shared: false },
    { input: changingText, expression: '"a".concat("b", ...[value])', shared: false },
    { input: changingText, expression: '((prefix) => prefix.concat(value))("a")', shared: false },
    { input: changingText, expression: '"abc".includes(value)', shared: false },
    { input: changingText, expression: '"abc".replace("a", value)', shared: false },
    { input: changingText, expression: '"abc".replace(value, "x")', shared: false },
    { input: changingText, expression: '"abc".replaceAll(value, "x")', shared: false },
    { input: changingText, expression: '"abc".replaceAll("a", value)', shared: false },
    { input: '/b/', expression: '"abc".replace(value, "x")', shared: true },
    { input: '/b/g', expression: '"abc".replaceAll(value, "x")', shared: true },
    { input: 'new RegExp("b", "g")', expression: '"abc".replaceAll(value, "x")', shared: true },
    { input: changingText, expression: '"abc".split(value).length', shared: false },
    { input: changingNumber, expression: '"abc".charAt(value)', shared: false },
    { input: changingNumber, expression: '"abc".slice(0, value)', shared: false },
    { input: changingText, expression: '"a".padStart(2, value)', shared: false },
    { input: '"tag"', expression: '"".concat(value)', shared: true },
    { input: '5', expression: '"".concat(value)', shared: true },
    { input: '{id: projectId}', expression: '"".concat(value)', shared: true },
    {
      input: changingNumber,
      expression: '(() => {let label = ""; label += value; return label === "0" ? null : 1;})()',
      shared: false,
    },
    {
      input: changingNumber,
      expression: '(() => {let total = value; return total *= 2;})()',
      shared: false,
    },
    {
      input: changingNumber,
      expression: '(() => {let total = 1; total = value; return total -= 1;})()',
      shared: false,
    },
    {
      input: changingNumber,
      expression: '(() => {let total = 1, delta = 0; delta = value; return total += delta;})()',
      shared: false,
    },
    {
      input: changingNumber,
      expression: '(() => {let bits = 4; return bits >>>= value;})()',
      shared: false,
    },
    {
      input: changingNumber,
      expression: '(() => {let total = value; return ++total;})()',
      shared: false,
    },
    {
      input: changingNumber,
      expression: '(() => {let total = value; return total--;})()',
      shared: false,
    },
    { input: '2', expression: '(() => {let total = value; return total *= 2;})()', shared: true },
    { input: changingJson, expression: 'JSON.parse(value)', shared: false },
    {
      input: changingJson,
      expression: 'JSON.parse(value, (_key, parsed) => parsed)',
      shared: false,
    },
    { input: '"true"', expression: 'JSON.parse(value)', shared: true },
    { input: '0', expression: 'JSON.parse(value)', shared: true },
    { input: '["null"]', expression: 'JSON.parse(value)', shared: true },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: 'Object.keys({[value]: true})[0]',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: 'Object.keys({[value as PropertyKey]: true})[0]',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: '({offset: 0})[value]',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: 'value in {offset: 0}',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: '(({[value]: field}) => field)({offset: 0})',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: 'Object.keys({[value]() {return 1;}})[0]',
      shared: false,
    },
    { input: 'projectId', expression: 'Object.keys({[value]: true})[0]', shared: true },
    { input: '3', expression: '({3: true})[value]', shared: true },
    { input: 'projectId.length', expression: '({3: true})[value]', shared: true },
    { input: 'Symbol("key")', expression: 'value in {}', shared: true },
    { input: 'Symbol.for("key")', expression: 'value in {}', shared: true },
    { input: '{label: projectId}', expression: 'Object.keys({[value]: true})[0]', shared: true },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: 'Reflect.get({offset: 0}, value)',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: 'Object.hasOwn({}, value)',
      shared: false,
    },
    {
      input: '() => Date.now() % 2 ? "a" : "z"',
      expression:
        '(() => {const rows = [{label: "first", toString: value}, {label: "second", toString: () => "m"}]; rows.sort(); return rows[0].label;})()',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: '[value, "m"].toSorted(undefined)[0] === value',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression:
        '(() => {const compare = value ? undefined : () => 0; return [value, "m"].sort(compare)[0] === value;})()',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: '[value, "m"].sort(...[void 0])[0] === value',
      shared: false,
    },
    { input: '[]', expression: 'value.toSorted().length', shared: true },
    {
      input: '{toString() {return String(Date.now());}}',
      expression:
        '(() => {const rows = [value]; rows.push("m"); return rows.sort()[0] === value;})()',
      shared: false,
    },
    { input: 'projectId', expression: '[value, "m"].toSorted()[0]', shared: true },
    { input: 'new Uint8Array([9, 2])', expression: 'value.sort()[0]', shared: true },
    {
      input: '[1, {valueOf() {return Date.now();}}]',
      expression: 'Math.max(...value)',
      shared: false,
    },
    { input: '[]', expression: 'Math.round(...value)', shared: true },
    { input: '{valueOf() {return Date.now();}}', expression: 'Math.round(value)', shared: false },
    { input: '{valueOf() {return Date.now();}}', expression: 'Math.pow(2, value)', shared: false },
    {
      input: '{valueOf() {return Date.now();}}',
      expression: 'Math.max(...[1, value])',
      shared: false,
    },
    {
      input: '{valueOf() {return Date.now();}}',
      expression: '(() => {const args = [0]; args[0] = value; return Math.round(...args);})()',
      shared: false,
    },
    {
      input: '{valueOf() {return Date.now();}}',
      expression: '(() => {const math = Math; return math.hypot(0, value);})()',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: 'parseInt(value, 10)',
      shared: false,
    },
    {
      input: '{valueOf() {return Date.now();}}',
      expression: 'String.fromCharCode(65, value)',
      shared: false,
    },
    { input: '12.5', expression: 'Math.round(value)', shared: true },
    { input: '{label: projectId}', expression: 'Math.round(value)', shared: true },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: '[value].join(",")',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: '[value].toString()',
      shared: false,
    },
    {
      input: '[{toString() {return String(Date.now());}}]',
      expression: 'value.join(",")',
      shared: false,
    },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: '[].join(value)',
      shared: false,
    },
    { input: 'projectId', expression: '[value].join(",")', shared: true },
    { input: '[projectId, 1]', expression: 'value.join(",")', shared: true },
    { input: '{label: projectId}', expression: '[value].join(",")', shared: true },
    { input: '[]', expression: 'value.join(",")', shared: true },
    {
      input: '{valueOf() {return Date.now();}, toString() {return String(Date.now());}}',
      expression: '[0].map(() => value).join(",")',
      shared: false,
    },
    { input: 'projectId', expression: '[[value], null, , 5].join(",")', shared: true },
    {
      input: '{toString() {return String(Date.now());}}',
      expression: '(() => {const rows = []; rows.push(value); return rows.join(",");})()',
      shared: false,
    },
    { input: '{join() { return 42; }}', expression: 'value.join(value)', shared: true },
    {
      input: '{toString() {return String(Date.now());}}',
      expression:
        '(() => {const list = [value]; if (typeof value === "number") list.join = () => "fixed"; return list.join();})()',
      shared: false,
    },
    {
      input: '() => Date.now()',
      expression: 'JSON.stringify({included: {toJSON: value}}, ["included"])',
      shared: false,
    },
    {
      input: '() => Date.now()',
      expression: 'JSON.stringify({row: [{1: {toJSON: value}}]}, ["row", 1])',
      shared: false,
    },
    {
      input: '() => Date.now()',
      expression: 'JSON.stringify([{toJSON: value}], [])',
      shared: false,
    },
    { input: '() => Date.now()', expression: 'JSON.stringify({toJSON: value}, [])', shared: false },
    {
      input: '() => Date.now()',
      expression: 'JSON.stringify({get included() {return value();}}, ["included"])',
      shared: false,
    },
    {
      input: '() => Date.now()',
      expression: 'JSON.stringify({get toJSON() {value(); return () => 1;}}, [])',
      shared: false,
    },
    {
      input: '() => Date.now()',
      expression:
        '(() => {const keys = ["keep"]; keys.push("ignored"); return JSON.stringify({ignored: {toJSON: value}}, keys);})()',
      shared: false,
    },
    {
      input: '() => Date.now()',
      expression:
        '(() => {const args = [{ignored: {toJSON: value}}, ["keep"]] as const; args[1].push("ignored"); return JSON.stringify(...args);})()',
      shared: false,
    },
    {
      input: '() => Date.now()',
      expression:
        '(() => { let stamp = 0; new Promise(resolve => { stamp = value(); resolve(stamp); }); return stamp; })()',
      shared: false,
    },
    {
      input: '() => 42',
      expression:
        '(() => { let stamp = 0; new Promise(resolve => { stamp = value(); resolve(stamp); }); return stamp; })()',
      shared: true,
    },
    { input: '() => Date.now()', expression: 'new Promise(value)', shared: false },
    { input: '() => 42', expression: 'new Promise(value)', shared: true },
    {
      input: '() => Date.now()',
      expression: 'new globalThis.Promise(...[value] as const)',
      shared: false,
    },
    { input: '() => Date.now()', expression: 'new Promise([value].at(0)!)', shared: false },
    {
      input: '() => Date.now()',
      expression: 'new Promise((_ok, _fail, extra = value()) => {})',
      shared: false,
    },
    {
      input: '{toString() { return String(Date.now()); }}',
      expression: 'String(value)',
      shared: false,
    },
    { input: '{valueOf() { return Date.now(); }}', expression: 'Number(value)', shared: false },
    {
      input: '{[Symbol.toPrimitive]() { return Date.now(); }}',
      // eslint-disable-next-line no-template-curly-in-string -- This is the hook's source text.
      expression: '`v=${value}`',
      shared: false,
    },
    { input: '{valueOf() { return Date.now(); }}', expression: 'value + 1', shared: false },
    { input: 'projectId', expression: 'String(value)', shared: true },
    { input: '{label: projectId}', expression: 'String(value)', shared: true },
  ])('judges $expression with $input', async ({ input, expression, shared }) => {
    const app = await application({
      'hooks/use-label.ts': [
        "import {useState} from 'react';",
        `export function useLabel(value) { return useState(() => ${expression}); }`,
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {useLabel} from '@/hooks/use-label';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        `const [label] = useLabel(${input});`,
        'return <p>{typeof label} {projectId}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(
      result.manifest?.routes.find((route) => route.route === '/boards/[projectId]'),
    ).toMatchObject({ shared });
  });

  it.each<SerializedRow>([
    {
      value: '() => Date.now()',
      data: '{optional: {toJSON() {return;}}}',
      replacer: '(_key, entry = value()) => entry',
      shared: false,
    },
    {
      value: '() => Date.now()',
      data: '{optional: {toJSON() {}}}',
      replacer: '(_key, entry = value()) => entry',
      shared: false,
    },
    {
      value: '() => Date.now()',
      data: '{optional: {toJSON(key) {if (key) return; return 1;}}}',
      replacer: '(_key, entry = value()) => entry',
      shared: false,
    },
    {
      value: '() => 1',
      data: '{optional: {toJSON() {return;}}}',
      replacer: '(_key, entry = value()) => entry',
      shared: true,
    },
    {
      value: '() => Date.now()',
      data: '{read: value, toJSON(): string {return String(this.read());}}',
      shared: false,
    },
    {
      value: "key => key === '' ? {nested: {toJSON: () => Date.now()}} : 1",
      data: '1',
      replacer: 'value',
      shared: false,
    },
    { value: '{toJSON: () => String(Date.now())}', shared: false },
    { value: '() => ({toJSON: () => String(Date.now())})', factory: true, shared: false },
    {
      value: '() => (() => ({nested: {toJSON: () => Date.now()}}))()',
      factory: true,
      shared: false,
    },
    { value: '() => ({toJSON: () => "stable"})', factory: true, shared: true },
    { value: '{wrapper: [{toJSON() { return String(Date.now()); }}]}', shared: false },
    {
      value: '{toJSON: () => String(Date.now())}',
      replacer: '(_key, entry) => entry',
      shared: false,
    },
    { value: '{wrapper: [{toJSON() { return "stable"; }}]}', shared: true },
    { value: '{toJSON: () => ({nested: {toJSON: () => Date.now()}})}', shared: false },
    {
      value: '() => ({nested: {toJSON: () => Date.now()}})',
      data: '{toJSON: value}',
      shared: false,
    },
    { value: '() => ({nested: {toJSON: () => "stable"}})', data: '{toJSON: value}', shared: true },
    { value: '{value: "stable"}', replacer: '(_key, entry) => entry', shared: true },
  ])(
    'serializes caller input $value with shared=$shared (%#)',
    async ({ value, factory, data, replacer, shared, opaque }) => {
      const input = data ?? (factory === true ? 'value()' : 'value');
      const args = [input, replacer].filter((arg) => arg !== undefined).join(', ');
      const app = await application({
        'hooks/use-serialized.ts': [
          "import {useState} from 'react';",
          `export function useSerialized(value: ${factory === true ? '() => unknown' : 'unknown'}) {`,
          `return useState(() => JSON.stringify(${args})); }`,
        ].join('\n'),
        'components/public-board.reactive.tsx': [
          "import {useSerialized} from '@/hooks/use-serialized';",
          'export default function PublicBoard({projectId}: {projectId: string}) {',
          `const [value] = useSerialized(${value});`,
          'return <p>{value} {projectId}</p>; }',
        ].join('\n'),
      });
      apps.push(app);
      const result = compile(app);

      const route = result.manifest?.routes.find(
        (candidate) => candidate.route === '/boards/[projectId]',
      );
      const privateReason = expect.stringContaining(
        'cannot verify the callback invoked during state initialization',
      );

      expect(result.refusals).toStrictEqual([]);
      expect(route).toMatchObject({
        shared,
        ...(opaque === true && { private: privateReason }),
      });
    },
  );

  const inserted = {
    set: "{ const readers = new Set<typeof format>(); readers.add(format); let value = ''; readers.forEach(fn => { value = fn('x'); }); return value; }",
    mapValue:
      "{ const readers = new Map<string, typeof format>(); readers.set('key', format); let value = ''; readers.forEach(fn => { value = fn('x'); }); return value; }",
    mapKey:
      "{ const readers = new Map<typeof format, string>(); readers.set(format, 'key'); let value = ''; readers.forEach((_, fn) => { value = fn('x'); }); return value; }",
  };

  it.each([
    { expression: "'1'.replace(...args)", spread: true, shared: false },
    { expression: "'1'.replaceAll(...args)", spread: true, stable: true, shared: true },
    {
      expression:
        "{ const args: [string, typeof format] = ['never', () => 'ok']; args[0] = '1'; args[1] = format; return '1'.replace(...args); }",
      shared: false,
    },
    { expression: 'JSON.parse(...args)', spread: true, shared: false },
    { expression: 'JSON.stringify(...args)', spread: true, shared: false },
    { expression: 'JSON.stringify(...args)', spread: true, stable: true, shared: true },
    { expression: 'JSON.parse(...Object.freeze(args))', spread: true, shared: false },
    { expression: "Object.groupBy(['x'], format)", shared: false },
    { expression: "Map.groupBy(['x'], format)", shared: false },
    { expression: "Object.groupBy(['x'], format)", stable: true, shared: true },
    { expression: "Object.groupBy([,], (value = format('x')) => value)", shared: false },
    { expression: "Map.groupBy(new Set([format]), fn => fn('x'))", shared: false },
    { expression: "Map.groupBy(new Map([['x', format]]), ([,fn]) => fn('x'))", shared: false },
    {
      expression: "Object.groupBy(['x'], (entry, index, extra = format('extra')) => entry)",
      shared: false,
    },
    { expression: "'x'.replace('x', format)", shared: false },
    { expression: "'xyx'.replaceAll('x', format)", shared: false },
    { expression: "'x'.replace('x', format)", stable: true, shared: true },
    { expression: 'JSON.stringify({key: 42}, format)', shared: false },
    { expression: 'JSON.stringify({key: 42}, format)', stable: true, shared: true },
    { expression: "JSON.stringify([,], (_key, value = format('x')) => value)", shared: false },
    {
      expression: "JSON.stringify([,], (_key, value = format('x')) => value)",
      stable: true,
      shared: true,
    },
    { expression: "JSON.parse('42', format)", shared: false },
    {
      expression: `JSON.parse('{"label":"x"}', function (key, value) { if (key === 'label') { this.read = format; return this.read(value); } return value; })`,
      shared: false,
    },
    { expression: "new Set(['x']).forEach(format)", shared: false },
    { expression: "new Map([['key', 'x']]).forEach(format)", shared: false },
    { expression: inserted.set, shared: false },
    { expression: inserted.set, stable: true, shared: true },
    { expression: inserted.mapValue, shared: false },
    { expression: inserted.mapValue, stable: true, shared: true },
    { expression: inserted.mapKey, shared: false },
    { expression: inserted.mapKey, stable: true, shared: true },
  ])(
    'classifies $expression as shared=$shared (%#)',
    async ({ expression, stable, shared, spread }) => {
      const callback = stable === true ? '(key) => key.toUpperCase()' : '() => String(Date.now())';
      const signature =
        spread === true
          ? '...args: [string, (input: string) => string]'
          : 'format: (input: string) => string';
      const args = spread === true ? `'1', ${callback}` : callback;
      const app = await application({
        'hooks/use-formatted.ts': [
          "import {useState} from 'react';",
          `export function useFormatted(${signature}) {`,
          `return useState(() => ${expression}); }`,
        ].join('\n'),
        'components/public-board.reactive.tsx': [
          "import {useFormatted} from '@/hooks/use-formatted';",
          'export default function PublicBoard({projectId}: {projectId: string}) {',
          `const [value] = useFormatted(${args});`,
          'return <p>{String(value)} {projectId}</p>; }',
        ].join('\n'),
      });
      apps.push(app);
      const result = compile(app);

      expect(result.refusals).toStrictEqual([]);
      expect(
        result.manifest?.routes.find((route) => route.route === '/boards/[projectId]'),
      ).toMatchObject({
        shared,
      });
    },
  );
});
