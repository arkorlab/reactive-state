import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isVariableStatement,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { readsThis } from '../src/compiler/native-prototype-defines.ts';
import { globalPath, heldWhole } from '../src/compiler/native-prototype-globals.ts';
import { symbolKey } from '../src/compiler/native-prototype-write-calls.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { promiseSetInputs } from '../src/compiler/write-promise-set-inputs.ts';

describe('a key which a native reader receives', () => {
  it.each([
    { source: 'Symbol.iterator;', symbol: true },
    { source: 'Symbol.for("example");', symbol: true },
    { source: 'const S = Symbol; S.iterator;', symbol: true },
    { source: 'const S = Symbol; export type { S }; S.iterator;', symbol: true },
    { source: 'Symbol.length;', symbol: false },
    { source: 'Symbol.missing;', symbol: false },
    { source: 'const key = Symbol.iterator; key;', symbol: true },
    { source: 'const { description: key } = Symbol("example"); key;', symbol: false },
  ])('identifies a symbol in $source', ({ source, symbol }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'key.ts', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));

    expect(symbolKey(statement.expression)).toBe(symbol);
  });
});

describe('reads of a getter’s own receiver', () => {
  it.each([
    { body: 'return class extends this.Base {};', reads: true },
    { body: 'return class { [this.key]() {} };', reads: true },
    { body: 'return { [this.key]() {} };', reads: true },
    { body: 'class Local { read() { return this.label; } } return Local;', reads: false },
    { body: 'return { read() { return this.label; } };', reads: false },
    { body: 'return () => this.label;', reads: true },
  ])('follows evaluation of $body', ({ body, reads }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'getter.ts', `function getter() { ${body} }`);
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));

    expect(readsThis(fn)).toBe(reads);
  });
});

describe('paths selected from a global holder', () => {
  it.each([
    { code: 'const { Object: O } = globalThis; O.keys;', path: ['Object', 'keys'] },
    { code: 'const { process } = globalThis; process.cwd;', path: ['process', 'cwd'] },
    { code: 'const whole = globalThis; whole.Object.keys;', path: ['Object', 'keys'] },
    { code: '(process.cwd as unknown)!;', path: ['process', 'cwd'] },
    { code: 'const a = globalThis; const b = a; b.Array.isArray;', path: ['Array', 'isArray'] },
    { code: 'const a = globalThis; const { Object: O } = a; O.keys;', path: ['Object', 'keys'] },
    { code: 'const a = globalThis; const proc = a.process; proc.cwd;', path: ['process', 'cwd'] },
    { code: 'const root = {}; const a = root; a.Array.isArray;', path: undefined },
    { code: 'let a = globalThis; const b = a; a = other; b.Array;', path: undefined },
    { code: 'const a = b; const b = a; a.Array;', path: undefined },
    { code: 'const { Object: O = fallback } = globalThis; O.keys;', path: undefined },
    { code: 'const { ...rest } = globalThis; rest.keys;', path: undefined },
    { code: 'let { Object: O } = globalThis; O = fallback; O.keys;', path: undefined },
  ])('reads the selected path in $code', ({ code, path }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'holder.ts', code);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(globalPath(last.expression)).toStrictEqual(path);
  });
});

describe('local aliases of the global holder', () => {
  it.each([
    { local: true, tail: 'holder;' },
    { local: false, tail: 'export { holder };' },
    { local: false, tail: 'export default holder;' },
  ])('tracks whether the holder escapes in $tail', ({ local, tail }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'holder.ts', `const holder = globalThis; ${tail}`);
    const statement = parsed.sourceFile.statements[0];
    assert(statement !== undefined && isVariableStatement(statement));
    const declaration = statement.declarationList.declarations[0];
    assert(declaration?.initializer !== undefined);

    expect(heldWhole(declaration, declaration.initializer)).toBe(local);
  });
});

describe('the input of a native Promise batch', () => {
  it.each([
    { declaration: 'states', values: ['1', '2'] },
    { declaration: '{ ...states }', values: undefined },
  ])('reads the constructor input held by $declaration', ({ declaration, values }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'states.ts',
      `const ${declaration} = new Set([1, 2]); Promise.all(states);`,
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );
    const call = statement.expression;
    const input = call.arguments[0];
    assert(input !== undefined);

    expect(promiseSetInputs(call, input)?.values.map((value) => value.getText())).toStrictEqual(
      values,
    );
  });
});
