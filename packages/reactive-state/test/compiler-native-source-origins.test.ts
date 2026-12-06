import {
  type Expression,
  type SourceFile,
  isBigIntLiteral,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isExpressionStatement,
  isNewExpression,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { operatorNativeHolders } from '../src/compiler/native-operator-prototype.ts';
import { explicitNativeReaderOwner } from '../src/compiler/native-reader-explicit-subclass.ts';
import { nativeTeeReadableOwner } from '../src/compiler/native-tee-sources.ts';
import {
  quietWriterClasses,
  quietWriterOwner,
} from '../src/compiler/native-writer-subclass-history.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function lastValue(file: SourceFile): Expression {
  const statement = file.statements.at(-1);
  assert(statement !== undefined && isExpressionStatement(statement));
  return statement.expression;
}

describe('tee branch provenance', () => {
  it.each([
    { source: 'const [first] = stream.tee(); first;', expected: 'stream' },
    { source: 'const { 0: first, ...rest } = stream.tee(); first;', expected: 'stream' },
    { source: 'const { 0: first, ...rest } = stream.tee(); rest[0];', expected: undefined },
    { source: 'const { 0: first, ...rest } = stream.tee(); rest[1];', expected: 'stream' },
    { source: 'const { [which]: other, ...rest } = stream.tee(); rest[0];', expected: undefined },
  ])('reads the retained branch in $source', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'tee.ts', source);

    expect(nativeTeeReadableOwner(lastValue(parsed.sourceFile))?.getText()).toBe(expected);
  });
});

describe('native subclass references', () => {
  it.each([
    { use: 'new Child();', explicit: true },
    { use: 'Reflect.construct(Child, []);', explicit: true },
    { use: 'Child();', explicit: false },
    { use: 'Reflect.apply(Child, null, []);', explicit: false },
  ])('distinguishes construction in $use', ({ use, explicit }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'reader.ts',
      `class Child extends Response { constructor() { super(); } } ${use}`,
    );
    const declared = parsed.sourceFile.statements[0];
    assert(declared !== undefined && isClassDeclaration(declared));

    expect(
      explicitNativeReaderOwner(
        { classes: [declared], base: 'Response' },
        lastValue(parsed.sourceFile),
      ),
    ).toBe(explicit);
  });

  it.each([
    {
      source: 'class Child extends WritableStream {} class Other extends choose(Child) {}',
      quiet: false,
    },
    {
      source: 'class Child extends WritableStream implements Shape {} class Shape {} use(Shape);',
      quiet: true,
    },
    { source: 'class Child extends WritableStream {}', quiet: true },
  ])('retains runtime class identity in $source', ({ source, quiet }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'writer.ts', `${source} new Child();`);
    const declared = parsed.sourceFile.statements[0];
    const made = lastValue(parsed.sourceFile);
    assert(declared !== undefined && isClassDeclaration(declared) && isNewExpression(made));

    expect(
      quietWriterClasses(made.expression, { classes: [declared], base: 'WritableStream' }),
    ).toBe(quiet);
  });
});

describe('retained writer owner paths', () => {
  it.each([
    { use: '', quiet: true },
    { use: 'consume(box.slot);', quiet: false },
    { use: 'consume(box.slot.label);', quiet: true },
    { use: 'box.slot.refresh();', quiet: false },
    { use: 'box.slot.refresh?.();', quiet: false },
    { use: 'class Other extends helper(box.slot) {}', quiet: false },
  ])('checks the selected owner when $use', ({ use, quiet }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'owner.ts',
      `const box = { slot: {} }; box.slot.writer = makeWriter(); ${use} box.slot.writer;`,
    );
    const assignment = parsed.sourceFile.statements[1];
    assert(assignment !== undefined && isExpressionStatement(assignment));
    const value = assignment.expression;
    assert(isBinaryExpression(value) && isCallExpression(value.right));

    expect(quietWriterOwner(lastValue(parsed.sourceFile), value.right)).toBe(quiet);
  });

  it.each([
    { container: '{ writer: makeWriter() }', quiet: true },
    { container: 'register({ writer: makeWriter() })', quiet: false },
  ])('checks the original assignment of $container', ({ container, quiet }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'owner.ts',
      `const box = {}; box.slot = ${container}; box.slot.writer;`,
    );
    const assignment = parsed.sourceFile.statements[1];
    assert(assignment !== undefined && isExpressionStatement(assignment));
    const value = assignment.expression;
    assert(isBinaryExpression(value));
    const literal = isCallExpression(value.right) ? value.right.arguments[0] : value.right;
    assert(literal !== undefined && isObjectLiteralExpression(literal));
    const writer = literal.properties[0];
    assert(writer !== undefined && isPropertyAssignment(writer));

    expect(quietWriterOwner(lastValue(parsed.sourceFile), writer.initializer)).toBe(quiet);
  });
});

describe('a unary numeric result', () => {
  it.each([
    { source: '+1n;', expected: [] },
    { source: '+(-1n);', expected: [] },
    { source: '+1;', expected: ['Number'] },
    { source: '+input;', expected: ['Number'] },
  ])('classifies the result holder of $source', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'numeric.ts', source);
    const value = lastValue(parsed.sourceFile);
    const holders = operatorNativeHolders(value, (each) => {
      if (isBigIntLiteral(each)) return ['BigInt'];
      return isNumericLiteral(each) ? ['Number'] : undefined;
    });

    expect(holders).toStrictEqual(expected);
  });
});
