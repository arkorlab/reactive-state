import {
  type Expression,
  type SourceFile,
  isCallExpression,
  isExpressionStatement,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { copyWithinArrayViews } from '../src/compiler/framed-array-copywithin-views.ts';
import {
  fillArrayViews,
  fillDefinitelyWritesSlot,
} from '../src/compiler/framed-array-fill-views.ts';
import { arrayFromMapping } from '../src/compiler/framed-array-from-mapper.ts';
import { selectedArrayIndex } from '../src/compiler/framed-array-index.ts';
import type { ArrayElementView } from '../src/compiler/framed-array-rest.ts';
import { framedArrayAt } from '../src/compiler/framed-array-selections.ts';
import { literalArrayElements, literalArraySlots } from '../src/compiler/framed-array-slots.ts';
import { insertedErrors } from '../src/compiler/framed-array-source-readings.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function lastValue(file: SourceFile): Expression {
  const statement = file.statements.at(-1);
  assert(statement !== undefined && isExpressionStatement(statement));
  return statement.expression;
}

describe('array views of copyWithin', () => {
  it.each([
    { source: 'array.copyWithin(0, undefined, 0);', selected: 0 },
    { source: 'array.copyWithin(0, 0, undefined);', selected: undefined },
    { source: 'array.copyWithin(0, 0, 0, 42);', selected: 0 },
    { source: 'array.copyWithin(0, 0, 0, update(array));', selected: undefined },
    { source: 'array.copyWithin(indexAfterUpdate(array), 0, 0);', selected: undefined },
    { source: 'array.copyWithin(0, 0, 0, ...extra);', selected: undefined },
    {
      source: 'Array.prototype.copyWithin.call(array, 0, 0, 0, update(array));',
      selected: undefined,
    },
  ])(
    'selects the original index only for a quiet empty range in $source',
    ({ source, selected }) => {
      using api = openTypeScript();
      using parsed = parseModule(api, 'array.ts', source);
      const call = lastValue(parsed.sourceFile);
      assert(isCallExpression(call));
      const views = copyWithinArrayViews(call, { value: call, index: 0 });
      assert(views !== undefined);

      expect(views.map(({ index }) => index)).toStrictEqual([selected]);
    },
  );
});

describe('array views of fill', () => {
  it.each([
    { source: 'Array.prototype.fill.call({ 5: old, length: 1 }, next);', slot: 5, replaced: false },
    { source: 'Array.prototype.fill.call({ 1: old, length: 2 }, next);', slot: 1, replaced: true },
    { source: '[old].fill(next);', slot: 0, replaced: true },
    { source: '[first, old].fill(next, -1);', slot: 1, replaced: true },
    { source: '[old, last].fill(next, 0, -1);', slot: 0, replaced: true },
    { source: '[first, old].fill(next, 0, -1);', slot: 1, replaced: false },
    { source: '[old].fill(next, 0, void 0);', slot: 0, replaced: true },
    {
      source: 'Array.prototype.fill.call({ 1: old, length: 2 }, next, -1);',
      slot: 1,
      replaced: true,
    },
  ])(
    'checks the native length before dropping the original slot for $source',
    ({ source, slot, replaced }) => {
      using api = openTypeScript();
      using parsed = parseModule(api, 'array.ts', source);
      const call = lastValue(parsed.sourceFile);
      assert(isCallExpression(call));

      expect(fillDefinitelyWritesSlot(call, slot)).toBe(replaced);
    },
  );

  it('keeps a value after an unresolved fill spread', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'array.ts', '[old].fill(...values, next);');
    const call = lastValue(parsed.sourceFile);
    assert(isCallExpression(call));
    const views = fillArrayViews(call, { value: call, index: 0 });
    assert(views !== undefined);

    expect(views.map(({ value }) => value.getText())).toContain('next');
  });

  it('retains only the view for a slot outside the relative fill range', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'array.ts', '[first, last].fill(next, 0, -1);');
    const call = lastValue(parsed.sourceFile);
    assert(isCallExpression(call));

    expect(
      fillArrayViews(call, { value: call, index: 1 })?.map(({ value }) => value.getText()),
    ).toStrictEqual(['[first, last]']);
  });
});

describe('array.from mapper positions', () => {
  it.each([
    { source: 'Array.from([item], mapper);', expanded: false },
    { source: 'Array.from(...[[item], mapper]);', expanded: true },
    { source: 'Array.from([item], undefined);', expanded: undefined },
    { source: 'Array.from([item], void 0);', expanded: undefined },
    { source: 'const undefined = mapper; Array.from([item], undefined);', expanded: false },
  ])('classifies an actual mapper in $source', ({ source, expanded }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'array.ts', source);
    const call = lastValue(parsed.sourceFile);
    assert(isCallExpression(call));

    expect(arrayFromMapping(call)?.expanded).toBe(expanded);
  });
});

describe('stored primitive Array.at indices', () => {
  it.each([
    { written: 'false', value: 0 },
    { written: 'true', value: 1 },
    { written: 'null', value: 0 },
    { written: 'undefined', value: 0 },
    { written: 'void 0', value: 0 },
    { written: '"2"', value: 2 },
  ])('applies numeric indexing through const aliases of $written', ({ written, value }) => {
    using api = openTypeScript();
    const source = `const initial = ${written}; const index = initial; index;`;
    using parsed = parseModule(api, 'array.ts', source);

    expect(selectedArrayIndex(lastValue(parsed.sourceFile))).toBe(value);
  });

  it('selects the exact slot through the compiler reader', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'array.ts',
      'const index = true; [unrelated, retained].at(index);',
    );

    expect(
      framedArrayAt(lastValue(parsed.sourceFile), {
        error: (value) => isIdentifier(value) && value.text === 'unrelated',
        typed: () => false,
      }),
    ).toBe(false);
  });
});

describe('fixed literal slots and historical insertion reads', () => {
  it.each([
    { source: '([first, , last] as string[]);', slots: [0, 2] },
    { source: '(<string[]>[first, , last]);', slots: undefined },
  ])('uses the established assertion syntax for $source', ({ source, slots }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'array.ts', source);
    const value = lastValue(parsed.sourceFile);

    expect(literalArraySlots(value)).toStrictEqual(slots);
    expect(literalArrayElements(value)?.map((each) => each?.getText())).toStrictEqual(
      slots === undefined ? undefined : ['first', undefined, 'last'],
    );
  });

  it('keeps the previously captured boundary on the original spread source', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'array.ts',
      'const original = supplied(); const source = []; source.push(...original); const snapshot = [...source]; original.push(later); snapshot;',
    );
    const insertion = parsed.sourceFile.statements[2];
    const boundary = parsed.sourceFile.statements[3];
    assert(insertion !== undefined && isExpressionStatement(insertion) && boundary !== undefined);
    const call = insertion.expression;
    assert(isCallExpression(call) && isPropertyAccessExpression(call.expression));
    const pending: ArrayElementView[] = [];

    expect(
      insertedErrors(
        { value: call.expression.expression, index: undefined, capture: boundary },
        lastValue(parsed.sourceFile),
        {
          error: () => false,
        },
        pending,
      ),
    ).toBe(false);
    expect(pending.map(({ value }) => value.getText())).toStrictEqual(['original']);
    expect(pending.map(({ capture }) => capture === boundary)).toStrictEqual([true]);
  });
});
