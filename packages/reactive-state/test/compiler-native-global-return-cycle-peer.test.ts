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
});
