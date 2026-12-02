import {
  type Expression,
  type SourceFile,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeArgumentAt } from '../src/compiler/native-call-arguments.ts';
import { callableUses } from '../src/compiler/native-proto-callbacks.ts';
import { entryFunction } from '../src/compiler/native-proto-entries.ts';
import { elementAccessesOf, suppliedArguments } from '../src/compiler/native-proto-supplied.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** The fixture's call or read stands last. */
function lastValue(file: SourceFile): Expression {
  const statement = file.statements.at(-1);
  assert(statement !== undefined && isExpressionStatement(statement));
  return statement.expression;
}

describe('possible positions in a spread argument list', () => {
  it.each([
    { source: 'write(...xs, ...[candidate, ...ys]);', expected: true },
    { source: 'write(fixed, ...[candidate, ...ys]);', expected: true },
    { source: 'write(...[candidate, ...ys]);', expected: false },
    { source: 'write(...[fixed, ...xs, candidate]);', expected: true },
    { source: 'write(...xs, ...[fixed, ...[...ys, candidate]]);', expected: true },
    { source: 'write(...[fixed, middle, ...xs, candidate]);', expected: false },
  ])('reads the second position supplied by $source', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'arguments.ts', source);
    const call = lastValue(parsed.sourceFile);
    assert(isCallExpression(call));

    expect(
      nativeArgumentAt(call, call.arguments, 1)
        .map((value) => value.getText())
        .includes('candidate'),
    ).toBe(expected);
  });
});

describe('written calls to a local function', () => {
  it.each([
    {
      signature: 'value: unknown',
      use: '(read)(candidate);',
      values: ['candidate'],
      external: false,
    },
    {
      signature: 'this: void, value: unknown',
      use: 'read(candidate);',
      values: ['candidate'],
      external: false,
    },
    {
      signature: 'value: unknown',
      use: 'read(candidate); export type { read };',
      values: ['candidate'],
      external: false,
    },
    {
      signature: 'value: unknown',
      use: 'read(candidate); export { type read };',
      values: ['candidate'],
      external: false,
    },
    {
      signature: 'value: unknown',
      use: 'read(candidate); export { read as external };',
      values: ['candidate'],
      external: true,
    },
    {
      signature: 'value: unknown',
      use: 'class Child extends read(candidate) {}',
      values: ['candidate'],
      external: false,
    },
  ])('recognizes the runtime reference in $use', ({ signature, use, values, external }) => {
    using api = openTypeScript();
    const source = `function read(${signature}) { return class {}; } ${use}`;
    using parsed = parseModule(api, 'supplied.ts', source);
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const formal = fn.parameters.at(-1);
    assert(formal !== undefined);
    const supplied = suppliedArguments(formal);
    assert(supplied !== undefined);

    expect({
      values: supplied.values.map((value) => value.getText()),
      external: supplied.external,
      opaque: supplied.opaque,
    }).toStrictEqual({ values, external, opaque: false });
  });

  it('retains computed accesses in source order including runtime heritage', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'supplied.ts',
      'primary[first]; second[key]; class Child extends choose(parents[current]) {}',
    );

    expect(elementAccessesOf(parsed.sourceFile).map((value) => value.getText())).toStrictEqual([
      'primary[first]',
      'second[key]',
      'parents[current]',
    ]);
  });
});

describe('runtime entry functions', () => {
  it.each([
    { path: 'app/cards/route.ts', source: 'export function GET() {}', entry: true },
    { path: String.raw`app\cards\route.ts`, source: 'export function GET() {}', entry: true },
    {
      path: String.raw`app\cards\page.tsx`,
      source: 'export default function Page() {}',
      entry: true,
    },
    { path: 'app/cards/route.ts', source: 'export declare function GET(): void;', entry: false },
    {
      path: 'app/cards/route.ts',
      source: 'export function GET(value: string): void; export function GET(value: string) {}',
      entry: false,
    },
    {
      path: 'app/cards/route.ts',
      source: 'function read() {} export type { read as GET };',
      entry: false,
    },
  ])('reads $source at $path', ({ path, source, entry }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, path, source);
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));

    expect(entryFunction(fn)).toBe(entry);
  });
});

describe('native callback positions', () => {
  it.each([
    { body: 'const list = [candidate]; list.map(read);', callbacks: 1, calls: 0 },
    {
      body: 'const list = [candidate]; const alias = read; list.map(alias);',
      callbacks: 1,
      calls: 0,
    },
    {
      body: 'const list = { map(fn: unknown) { return []; } }; list.map(read);',
      callbacks: 0,
      calls: 0,
    },
    { body: 'const list = [candidate]; list.map = show; list.map(read);', callbacks: 0, calls: 0 },
    { body: 'class Child extends read(candidate) {}', callbacks: 0, calls: 1 },
  ])('reads only the uses supplied by $body', ({ body, callbacks, calls }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'callbacks.ts',
      `function read(value: unknown) { return class {}; } ${body}`,
    );
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const uses = callableUses(parsed.sourceFile, fn);

    expect(uses.callbacks).toHaveLength(callbacks);
    expect(uses.calls).toHaveLength(calls);
  });
});
