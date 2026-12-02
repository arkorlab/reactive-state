import {
  isArrowFunction,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isCallExpression,
  isExpressionStatement,
  isIdentifier,
  isSpreadElement,
  isVariableStatement,
  type SourceFile,
  type VariableDeclaration,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { copiedBelow } from '../src/compiler/middleware-rest-copies.ts';
import { holds } from '../src/compiler/middleware-selections.ts';
import { callbackMutation } from '../src/compiler/middleware-serialization-writes.ts';
import { mutatedCollection } from '../src/compiler/middleware-shared-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function variableAt(source: SourceFile, index: number): VariableDeclaration {
  const statement = source.statements[index];
  assert(statement !== undefined && isVariableStatement(statement));
  const declaration = statement.declarationList.declarations[0];
  assert(declaration !== undefined);
  return declaration;
}

describe('middleware collection copies', () => {
  it('retains a spread member that falls after an omitted array rest prefix', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'rest.ts',
      'const items = [...[{ label: "first" }, { label: "second" }]]; const [, ...rest] = items;',
    );
    const items = variableAt(parsed.sourceFile, 0).initializer;
    const rest = variableAt(parsed.sourceFile, 1).name;
    assert(items !== undefined && isArrayLiteralExpression(items) && isArrayBindingPattern(rest));
    const spread = items.elements[0];
    assert(
      spread !== undefined &&
        isSpreadElement(spread) &&
        isArrayLiteralExpression(spread.expression),
    );
    const member = spread.expression.elements.at(-1);
    const tail = rest.elements.at(-1);
    assert(tail !== undefined && isBindingElement(tail));

    expect(copiedBelow(member, items, tail)).toBe(true);
  });

  it.each([
    { structure: '{ __proto__: labels }', held: true },
    { structure: '{ ...{ __proto__: labels } }', held: false },
    { structure: '{ ...{ "__proto__": labels } }', held: false },
    { structure: '{ ...{ ["__proto__"]: labels } }', held: true },
    { structure: '{ ...{ __proto__ } }', held: true },
  ])('checks the identity retained by $structure', ({ structure, held }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'copies.ts',
      `const labels = []; const __proto__ = labels; const box = ${structure};`,
    );
    const labels = variableAt(parsed.sourceFile, 0).initializer;
    const box = variableAt(parsed.sourceFile, 2).initializer;
    assert(labels !== undefined && box !== undefined);

    expect(holds(box, labels)).toBe(held);
  });
});

describe('middleware native callbacks', () => {
  it.each([
    { labels: '[1, 2]', method: 'reduce', returned: 'list', retained: true },
    { labels: '[1, 2]', method: 'reduceRight', returned: 'list', retained: true },
    { labels: '[1]', method: 'reduce', returned: 'list', retained: false },
    { labels: '[1, 2]', method: 'reduce', returned: '0', retained: false },
  ])(
    'checks the $method accumulator over $labels returning $returned',
    ({ labels, method, returned, retained }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'reducers.ts',
        `const labels = ${labels}; labels.${method}((acc, _item, _index, list) => { acc[0] = 3; return ${returned}; }, []);`,
      );
      const statement = parsed.sourceFile.statements[1];
      assert(
        statement !== undefined &&
          isExpressionStatement(statement) &&
          isCallExpression(statement.expression),
      );
      const call = statement.expression;
      const callback = call.arguments[0];
      assert(callback !== undefined && isArrowFunction(callback));

      expect(
        callbackMutation(call, {
          functionOf: () => callback,
          mutates: (name) => name.text === 'acc',
          primitives: new Set(),
          retains: (value) => value.getText() === 'labels',
        }),
      ).toBe(retained);
    },
  );

  it.each([
    {
      labels: '[1, 2]',
      use: 'labels.reduce((acc, _item, _index, list) => { acc[0] = 3; return list; }, []);',
      mutated: true,
    },
    {
      labels: '[1, 2]',
      use: 'labels.reduceRight((acc, _item, _index, list) => { acc[0] = 3; return list; }, []);',
      mutated: true,
    },
    {
      labels: '{ status: "starting", toJSON() { this.status = "ready"; return this.status; } }',
      use: 'JSON.stringify(labels);',
      mutated: true,
    },
    {
      labels: '{ status: "ready", toJSON() { return this.status; } }',
      use: 'JSON.stringify(labels);',
      mutated: false,
    },
    {
      labels: '[1, 2]',
      use: 'JSON.stringify(labels, function () { const value = arguments[1]; if (Array.isArray(value)) value.push(3); return value; });',
      mutated: true,
    },
    {
      labels: '[1, 2]',
      use: 'JSON.stringify(labels, function (_key, value) { return value; });',
      mutated: false,
    },
    {
      labels: '[1, 2]',
      use: 'JSON.stringify(labels, function (_key, value) { function count() { return arguments.length; } return count() > 0 ? null : value; });',
      mutated: false,
    },
  ])('checks collection writes during $use', ({ labels, use, mutated }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'callbacks.ts', `const labels = ${labels}; ${use}`);
    const collection = variableAt(parsed.sourceFile, 0);
    assert(isIdentifier(collection.name));

    expect(mutatedCollection(collection.name, collection.initializer)).toBe(mutated);
  });
});
