import {
  type Block,
  isArrowFunction,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isSpreadElement,
  isVariableStatement,
  type SourceFile,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { copiedBelow } from '../src/compiler/middleware-rest-copies.ts';
import {
  holds,
  primitiveSnapshotValue,
  unchangedSnapshotSelection,
} from '../src/compiler/middleware-selections.ts';
import { callbackMutation } from '../src/compiler/middleware-serialization-writes.ts';
import { mutatedCollection } from '../src/compiler/middleware-shared-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function variableAt(source: SourceFile | Block, index: number): VariableDeclaration {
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

describe('lexical arguments in middleware replacers', () => {
  it.each([
    { callback: '(_key, value) => value', mutated: false, name: 'a readonly callback' },
    {
      callback: '() => { const source = arguments[0]; source.push(3); return null; }',
      mutated: true,
      name: 'the enclosing serializer arguments',
    },
  ])('checks $name', ({ callback, mutated }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'serializer.ts',
      `
        const labels = [1, 2];
        function asText(items) {
          return JSON.stringify(items, ${callback});
        }
        asText(labels);
      `,
    );
    const labels = variableAt(parsed.sourceFile, 0);
    assert(isIdentifier(labels.name));

    expect(mutatedCollection(labels.name, labels.initializer)).toBe(mutated);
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

describe('middleware serialization hooks', () => {
  it.each([
    { fields: '...{ toJSON() { this.status = 1; } }', mutated: true },
    { fields: '__proto__: { toJSON() { this.status = 1; } }', mutated: true },
    { fields: 'toJSON: externalHook', mutated: true },
    { fields: 'toJSON', mutated: true },
    { fields: 'toJSON: null, ...options', mutated: true },
    { fields: 'toJSON: null, [key]: externalHook', mutated: true },
    { fields: 'get toJSON() { return externalHook; }', mutated: true },
    { fields: '...options, toJSON: null', mutated: false },
    { fields: 'toJSON() { return this.status; }, __proto__: options', mutated: false },
    { fields: '__proto__: null, ["__proto__"]: options', mutated: false },
    { fields: 'toJSON: function () { return this.status; }', mutated: false },
  ])('checks the effective serialization hook in { $fields }', ({ fields, mutated }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'hooks.ts',
      `const row = { status: 0, ${fields} }; JSON.stringify(row);`,
    );
    const row = variableAt(parsed.sourceFile, 0);
    assert(isIdentifier(row.name));

    expect(mutatedCollection(row.name, row.initializer)).toBe(mutated);
  });

  it.each([
    { assignment: '', mutated: false },
    { assignment: 'format = externalHook;', mutated: true },
  ])('checks a named hook with assignment "$assignment"', ({ assignment, mutated }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'named-hook.ts',
      `function format() { return this.status; }
      ${assignment} const row = { status: 0, toJSON: format }; JSON.stringify(row);`,
    );
    const row = variableAt(parsed.sourceFile, parsed.sourceFile.statements.length - 2);
    assert(isIdentifier(row.name));

    expect(mutatedCollection(row.name, row.initializer)).toBe(mutated);
  });
});

describe('middleware snapshot primitives', () => {
  it.each([
    {
      what: 'a parameter',
      source: 'function snapshot(undefined: { flag: boolean }) { const value = undefined; }',
      primitive: false,
    },
    {
      what: 'an imported value',
      source:
        'import { supplied as undefined } from "./values.js"; function snapshot() { const value = undefined; }',
      primitive: false,
    },
    {
      what: 'a local binding',
      source: 'function snapshot() { const undefined = { flag: true }; const value = undefined; }',
      primitive: false,
    },
    {
      what: 'the global value next to an unrelated parameter',
      source:
        'function other(undefined: unknown) {} function snapshot() { const value = undefined; }',
      primitive: true,
    },
    {
      what: 'a primitive literal',
      source: 'function snapshot(undefined: unknown) { const value = false; }',
      primitive: true,
    },
  ])('classifies $what', ({ source, primitive }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'snapshot.ts', source);
    const fn = parsed.sourceFile.statements.at(-1);
    assert(fn !== undefined && isFunctionDeclaration(fn) && fn.body !== undefined);
    const value = variableAt(fn.body, fn.body.statements.length - 1).initializer;
    assert(value !== undefined);

    expect(primitiveSnapshotValue(value, new Set([SyntaxKind.FalseKeyword]))).toBe(primitive);
  });
});

describe('lexical bindings of a middleware snapshot', () => {
  it.each([
    {
      what: 'an imported alias',
      source: 'import { supplied as undefined } from "./values.js"; const value = undefined;',
      unchanged: false,
    },
    { what: 'the global value', source: 'const value = undefined;', unchanged: true },
    {
      what: 'an unchanged local binding',
      source: 'const label = "draft"; const value = label;',
      unchanged: true,
    },
  ])('checks $what', ({ source, unchanged }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'snapshot.ts', source);
    const { sourceFile } = parsed;
    const value = variableAt(sourceFile, sourceFile.statements.length - 1).initializer;
    assert(value !== undefined && isIdentifier(value));

    expect(unchangedSnapshotSelection(value, [value])).toBe(unchanged);
  });
});

describe('object rest copies of accessors', () => {
  it.each([
    { pattern: '...rest', write: 'rest.entry.allowed = true', mutated: true },
    { pattern: '...rest', write: 'const saved = rest.entry; saved.allowed = true', mutated: true },
    { pattern: '...rest', write: 'publish(rest)', mutated: true },
    { pattern: 'entry: taken, ...rest', write: 'publish(rest)', mutated: false },
    { pattern: '...rest', write: 'rest.other.allowed = true', mutated: false },
  ])('tracks $write through { $pattern }', ({ pattern, write, mutated }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'getters.ts',
      `const decision = { allowed: false };
      const { ${pattern} } = { get entry() { return decision; }, other: {} }; ${write};`,
    );
    const decision = variableAt(parsed.sourceFile, 0);
    assert(isIdentifier(decision.name));

    expect(mutatedCollection(decision.name, decision.initializer)).toBe(mutated);
  });
});
