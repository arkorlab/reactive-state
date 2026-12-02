import { isExpressionStatement, isVariableStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { holds, selectedValue, unreadReaches } from '../src/compiler/middleware-selections.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('object rest copies of spread elements', () => {
  it.each([
    { rest: 'const { ...copy } = { ...[...items] };', access: 'copy[0]', retained: true },
    {
      rest: 'const { ...copy } = { ...["heading", ...items] };',
      access: 'copy[0]',
      retained: false,
    },
    {
      rest: 'const { 0: picked, ...copy } = { ...[...items] };',
      access: 'copy[0]',
      retained: false,
    },
    { rest: 'const { ...copy } = { ...[...items] };', access: 'copy', retained: false },
    {
      rest: 'const { ...copy } = { ...{ 0x1: card }, ...{ title: "heading" } };',
      access: 'copy[1]',
      retained: true,
    },
    {
      rest: 'const { ...copy } = { ...{ title: "heading" }, ["0"]: card };',
      access: 'copy[0]',
      retained: true,
    },
    {
      rest: 'const { ...copy } = { 0: card, ...{ title: "heading" } };',
      access: 'copy[0]',
      retained: true,
    },
    {
      rest: 'const { ...copy } = { ...{ title: "heading" }, [slot]: card };',
      access: 'copy[0]',
      retained: true,
    },
    {
      rest: 'const { ...copy } = { ...{ 1: card }, ...{ title: "heading" } };',
      access: 'copy[0]',
      retained: false,
    },
    {
      rest: 'const { 0: picked, ...copy } = { ...{ 0: card }, ...{ title: "heading" } };',
      access: 'copy[0]',
      retained: false,
    },
    {
      rest: 'const { ...copy } = { ...{ selected: card }, ...{ title: "heading" } };',
      access: 'copy.selected',
      retained: true,
    },
    {
      rest: 'const { ...copy } = { ...{ selected: card }, ...{ title: "heading" } };',
      access: 'copy["selected"]',
      retained: true,
    },
    {
      rest: 'const { ...copy } = { ...{ selected: card }, ...{ title: "heading" } };',
      access: 'copy.other',
      retained: false,
    },
  ])('tracks the possible retained value of $access after $rest', ({ rest, access, retained }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'rest.ts',
      `
      const card = { title: 'card' };
      const items = [card];
      ${rest}
      ${access};
    `,
    );
    const [card, items, , read] = parsed.sourceFile.statements;
    assert(card !== undefined && isVariableStatement(card));
    assert(items !== undefined && isVariableStatement(items));
    assert(read !== undefined && isExpressionStatement(read));
    const value = card.declarationList.declarations[0]?.initializer;
    const wrapper = items.declarationList.declarations[0]?.initializer;
    assert(value !== undefined && wrapper !== undefined);
    const receiver = read.expression;

    expect(unreadReaches(receiver, value)).toBe(retained);
    expect(holds(receiver, wrapper, true)).toBe(false);
  });
});

describe('possible retention under an object rest exclusion', () => {
  it.each([
    { excluded: '[slot]', input: '{ ...[card] }', member: '[0]', retained: true },
    { excluded: '[slot]', input: '[card]', member: '[0]', retained: true },
    { excluded: '[slot]', input: '{ card }', member: '.card', retained: true },
    { excluded: '0', input: '{ ...[card] }', member: '[0]', retained: false },
    { excluded: '0', input: '[card]', member: '[0]', retained: false },
    { excluded: 'card', input: '{ card }', member: '.card', retained: false },
  ])('tracks $input with $excluded excluded', ({ excluded, input, member, retained }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'rest.ts',
      `
      const card = { title: 'card' };
      const { ${excluded}: taken, ...copy } = ${input};
      copy;
      copy${member};
    `,
    );
    const [card, , whole, read] = parsed.sourceFile.statements;
    assert(card !== undefined && isVariableStatement(card));
    assert(whole !== undefined && isExpressionStatement(whole));
    assert(read !== undefined && isExpressionStatement(read));
    const value = card.declarationList.declarations[0]?.initializer;
    assert(value !== undefined);

    expect(holds(whole.expression, value, true)).toBe(retained);
    expect(unreadReaches(read.expression, value)).toBe(retained);
    expect(selectedValue(read.expression)).toBeUndefined();
  });
});
