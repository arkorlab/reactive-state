import {
  type Expression,
  isClassDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isVariableStatement,
} from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { functionNodes } from '../src/compiler/cross-functions.ts';
import { objectMethods } from '../src/compiler/held-object-methods.ts';
import { answersOf } from '../src/compiler/kept-code.ts';
import { unknownMethod } from '../src/compiler/method-uncertainty.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { declaringOf } from '../src/compiler/write-declarations.ts';
import type { Callees } from '../src/compiler/write-handed-formals.ts';
import { formalBehind } from '../src/compiler/write-handed-origins.ts';

function classesOf(callee: Expression) {
  const declaration = isIdentifier(callee) ? declaringOf(callee)?.own : undefined;
  return declaration !== undefined && isClassDeclaration(declaration) ? [declaration] : [];
}

const CALLEES: Callees = {
  functionsOf: (callee, keys) => ({ functions: functionNodes(callee, keys), unread: false }),
  classesOf,
  classesAlone: (callee) => classesOf(callee).length > 0,
  replacedOn: () => false,
  nativeShadowed: () => false,
  givenOn: vi.fn<Callees['givenOn']>(),
  nativePathOf: vi.fn<Callees['nativePathOf']>(),
  nativeOpen: () => false,
};

describe('origins retained through multiple call contexts', () => {
  it.each([
    {
      body: 'const box = { nested: {} }; box.nested.item = original; return box.nested.item;',
      expected: true,
    },
    {
      body: 'const box = { nested: {} }; box["nested"].item = original; return box.nested;',
      expected: true,
    },
    {
      body: 'const box = { nested: {} }; box.nested.item = original; return box;',
      expected: false,
    },
    {
      body: 'const box = { nested: {} }; box.nested.item = { label: "local" }; return box.nested.item;',
      expected: false,
    },
    {
      body: 'function Box() { return original; } return new Box().label;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { return { label: original }; } } return new Box().label;',
      expected: true,
    },
    {
      body: 'function Box(value) { this.label = value; } return new Box(original).label;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { return { label: { text: "local" } }; } } return new Box().label;',
      expected: false,
    },
    {
      body: 'function Box() { return original; } const box = new Box(); return flag ? box : box.label;',
      expected: true,
    },
    {
      body: 'function Box() { return original; } const box = new Box(); return flag ? box.label : box;',
      expected: true,
    },
    {
      body: 'function Box() { return { label: "local" }; } const box = new Box(); return flag ? box : box.label;',
      expected: false,
    },
    {
      body: 'function choose(value, again) { return again ? choose(original, false) : value; } return choose({ label: "local" }, true);',
      expected: true,
    },
    {
      body: 'function choose(value, again) { return again ? choose(value, false) : value; } return choose({ label: "local" }, true);',
      expected: false,
    },
  ])('traces the formal in $body', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'origin.ts',
      `export function outer(original, flag) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('the effective object getter paired with a setter', () => {
  it.each([
    { fields: 'get [key]() { return function label() {}; }, set run(value) {}', unread: true },
    { fields: 'get run() { return function label() {}; }, set run(value) {}', unread: true },
    {
      fields: 'get [key]() { return function label() {}; }, ...{ run: 0 }, set run(value) {}',
      unread: false,
    },
    { fields: '[key]: 0, set run(value) {}', unread: false },
    { fields: '...source, set run(value) {}', unread: false },
    { fields: 'set run(value) {}', unread: false },
  ])('reads setter uncertainty in $fields', ({ fields, unread }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'accessor.ts', `const object = { ${fields} };`);
    const [statement] = parsed.sourceFile.statements;
    assert(statement !== undefined && isVariableStatement(statement));
    const value = statement.declarationList.declarations[0]?.initializer;
    assert(value !== undefined && isObjectLiteralExpression(value));

    const methods = objectMethods(value);

    expect(methods.get('run')).toStrictEqual([]);
    expect(unknownMethod(methods, 'run')).toBe(unread);
  });
});
