import { describe, expect, it } from 'vitest';

import { nativeGlobalWriters } from '../src/compiler/native-global-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native global helper return cycles', () => {
  it('stops at the same original call and member path', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fixture.ts',
      'function one(){return two()} function two(){return one()} export function put(value){one().field=value}',
    );

    expect(nativeGlobalWriters(['fixture.ts'], () => parsed.sourceFile).size).toBe(0);
  });

  it('retains the native holder in a productive alternative of the same cycle', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fixture.ts',
      'function one(flag){return flag ? Math : two(flag)} function two(flag){return one(flag)} export function put(value){two(value).field=value}',
    );
    const writers = nativeGlobalWriters(['fixture.ts'], () => parsed.sourceFile);

    expect(writers.get('Math')).toBe('fixture.ts');
    expect(writers.has('Date')).toBe(false);
  });

  it.each([
    ['Object.prototype.value = 3;', 'Object.prototype', 'Object'],
    ['Error.prototype.value = 3;', 'Error.prototype', 'Error'],
    ['const proto = Object.prototype; proto.value = 3;', 'Object.prototype', 'Object'],
    ['const proto = Error.prototype; proto.value = 3;', 'Error.prototype', 'Error'],
    [
      'Object.getPrototypeOf(Uint8Array.prototype).value = 3;',
      '%TypedArray%.prototype',
      '%TypedArray%',
    ],
    ['Object.getPrototypeOf(Uint8Array).value = 3;', '%TypedArray%', '%TypedArray%.prototype'],
    ['Object.value = 3;', 'Object', 'Object.prototype'],
    ['Error.value = 3;', 'Error', 'Error.prototype'],
  ] as const)(
    'keeps the holder of %s separate from its own constructor or prototype',
    (source, selected, other) => {
      using api = openTypeScript();
      using parsed = parseModule(api, 'fixture.ts', `export function put() { ${source} }`);
      const writers = nativeGlobalWriters(['fixture.ts'], () => parsed.sourceFile);

      expect([...writers.keys()]).toContain(selected);
      expect(writers.has(other)).toBe(false);
    },
  );
});
