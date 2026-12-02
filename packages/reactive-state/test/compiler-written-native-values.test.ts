import {
  type SourceFile,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableStatement,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isReturnStatement,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { iteratorHelperSource } from '../src/compiler/framed-iterator-helper-source.ts';
import { framedLogicalValues } from '../src/compiler/framed-native-logical-values.ts';
import { framedReadableWriterInput } from '../src/compiler/framed-readable-writer-input.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { referencesOf } from '../src/compiler/write-handed-references.ts';
import { mapperBranchValues } from '../src/compiler/write-mapper-branch-values.ts';
import { memberName } from '../src/compiler/write-member-names.ts';
import { varInitializersIn } from '../src/compiler/write-var-initializers.ts';

function finalExpression(file: SourceFile) {
  const last = file.statements.at(-1);
  assert(last !== undefined && isExpressionStatement(last));
  return last.expression;
}

describe('sources of written native values', () => {
  it.each([
    { steps: '.drop(2).take(1)', index: 2 },
    { steps: '.drop(9007199254740991).take(1)', index: Number.MAX_SAFE_INTEGER },
    { steps: '.drop(Number.MAX_SAFE_INTEGER).take(2)', index: Number.MAX_SAFE_INTEGER },
    { steps: '.drop(9007199254740991).drop(1).take(1)', index: null },
    { steps: '.drop(9007199254740991).drop(1).take(0)', index: -1 },
  ])('selects an exact first index only when representable for $steps', ({ steps, index }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'iterator.ts', `Iterator.from(input)${steps}.next();`);
    const next = finalExpression(parsed.sourceFile);
    assert(isCallExpression(next) && isPropertyAccessExpression(next.expression));
    const target = next.expression;
    assert(isCallExpression(target.expression));

    expect(iteratorHelperSource(target.expression, next)?.index).toBe(index);
  });

  it.each([
    { setup: 'const saved = Number.MAX_SAFE_INTEGER;', expected: Number.MAX_SAFE_INTEGER },
    { setup: 'const Number = { MAX_SAFE_INTEGER: 2 };', expected: undefined },
    { setup: 'Number = replacement;', expected: undefined },
    { setup: 'globalThis.Number = replacement;', expected: undefined },
  ])(
    'uses the named iterator limit only with its original binding after $setup',
    ({ setup, expected }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'iterator.ts',
        `${setup} Iterator.from(input).drop(Number.MAX_SAFE_INTEGER).take(1).next();`,
      );
      const next = finalExpression(parsed.sourceFile);
      assert(isCallExpression(next) && isPropertyAccessExpression(next.expression));

      expect(iteratorHelperSource(next.expression.expression, next)?.index).toBe(expected);
    },
  );

  it('drops native helper evidence after a written prototype replacement', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'iterator-method.ts',
      'Iterator.prototype.drop = custom; Iterator.from(input).drop(1).next();',
    );
    const call = finalExpression(parsed.sourceFile);
    assert(isCallExpression(call) && isPropertyAccessExpression(call.expression));

    expect(iteratorHelperSource(call.expression.expression, call)).toBeUndefined();
  });

  it.each([
    { text: '/x/ && other', selected: 'other' },
    { text: '(class {}) || other', selected: '(class {})' },
  ])('selects the reachable value of $text', ({ text, selected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'logical.ts', `${text};`);

    expect(
      framedLogicalValues(finalExpression(parsed.sourceFile))?.map((value) => value.getText()),
    ).toStrictEqual([selected]);
  });

  it.each([
    { text: '({ value })', readable: true },
    { text: 'Promise.resolve({ value: 1 })', readable: true },
    { text: 'Promise.resolve({ then: handler })', readable: false },
    { text: 'Promise.resolve(unknown)', readable: false },
  ])('checks written Promise inputs in $text', ({ text, readable }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'writer.ts', `${text};`);

    expect(
      framedReadableWriterInput(
        finalExpression(parsed.sourceFile),
        (value) => isIdentifier(value) && value.text === 'value',
      ),
    ).toBe(readable);
  });
});

describe('write source names and scopes', () => {
  it('reads signed numeric keys and normalized numeric separators', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'keys.ts',
      'const keys = { [-1]: 0, [+1.50]: 0, 1_000: 0, [-0]: 0 };',
    );
    const decl = parsed.sourceFile.statements[0];
    assert(decl !== undefined && isVariableStatement(decl));
    const object = decl.declarationList.declarations[0]?.initializer;
    assert(object !== undefined && isObjectLiteralExpression(object));

    expect(
      object.properties.map((property) => {
        assert(isPropertyAssignment(property));
        return memberName(property.name);
      }),
    ).toStrictEqual(['-1', '1.5', '1000', '0']);
  });

  it('keeps runtime heritage and ignores type names and parameter redeclarations', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'references.ts',
      'function read(Base) { var Base; class Child extends Base {} interface Shape extends Base {} return Base; }',
    );
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const param = fn.parameters[0];
    assert(param !== undefined && isIdentifier(param.name));

    expect(
      referencesOf({ declaration: param, name: param.name, scope: fn }).map((id) =>
        id.parent.getText(),
      ),
    ).toStrictEqual(['Base', 'return Base;']);
  });

  it('keeps namespace initializers in their own scope', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'namespace.ts',
      'var local = 1; namespace N { var local = 2; }',
    );
    const values = varInitializersIn(parsed.sourceFile).get('local');

    expect(values?.map((decl) => decl.initializer?.getText())).toStrictEqual(['1']);
  });

  it.each([
    { binding: 'rest', selected: 'input' },
    { binding: '{ ...rest }', selected: 'rest' },
  ])('distinguishes a whole binding from a rest copy in $binding', ({ binding, selected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'mapper.ts',
      `function map(input) { const ${binding} = input; return rest; }`,
    );
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const end = fn.body?.statements.at(-1);
    assert(end !== undefined && isReturnStatement(end) && end.expression !== undefined);

    expect(mapperBranchValues(end.expression, fn)?.map((value) => value.getText())).toStrictEqual([
      selected,
    ]);
  });
});
