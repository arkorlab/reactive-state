import { type Expression, isExpressionStatement, isVariableStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { holds, selectedValue, unreadReaches } from '../src/compiler/middleware-selections.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('object rest copies of spread elements', () => {
  it.each([
    { rest: 'const { ...copy } = { ...items };', access: 'copy[0]', retained: true },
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

    expect(selectedValue(receiver) === value || unreadReaches(receiver, value)).toBe(retained);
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

describe('rest copies of arrays exposed before capture', () => {
  it('keeps an array stored as a normal object property available for later selection', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'rest.ts',
      `
      const slots = ['heading'];
      const { ...copy } = { slots };
      copy.slots[0];
    `,
    );
    const read = parsed.sourceFile.statements.at(-1);
    assert(read !== undefined && isExpressionStatement(read));

    expect(selectedValue(read.expression)?.getText()).toBe("'heading'");
  });

  it.each([
    { before: 'slots.reverse()', after: '', retained: true },
    { before: 'slots.unshift({ title: "heading" })', after: '', retained: true },
    { before: '', after: 'slots.reverse()', retained: false },
  ])(
    'tracks retention with $before before capture and $after after capture',
    ({ before, after, retained }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'rest.ts',
        `
        const card = { title: 'card' };
        const slots = [card, { title: 'other' }];
        ${before};
        const { 0: taken, ...copy } = slots;
        ${after};
        copy;
        copy[1];
        copy[0];
      `,
      );
      const card = parsed.sourceFile.statements[0];
      const [whole, indexed, excluded] = parsed.sourceFile.statements.slice(-3);
      assert(card !== undefined && isVariableStatement(card));
      assert(whole !== undefined && isExpressionStatement(whole));
      assert(indexed !== undefined && isExpressionStatement(indexed));
      assert(excluded !== undefined && isExpressionStatement(excluded));
      const value = card.declarationList.declarations[0]?.initializer;
      assert(value !== undefined);

      expect(holds(whole.expression, value, true)).toBe(retained);
      expect(unreadReaches(indexed.expression, value)).toBe(retained);
      expect(unreadReaches(excluded.expression, value)).toBe(false);
      expect(selectedValue(indexed.expression)?.getText()).toBe(
        retained ? undefined : "{ title: 'other' }",
      );
    },
  );
});

describe('member reads through successive rest copies', () => {
  it('keeps a reordered array and a nested rest source possible without a stale selection', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'rest.ts',
      `
      const metadata = { title: 'card' };
      const { ...outer } = { slots: [{ metadata }, { metadata: { title: 'other' } }] };
      const slots = outer.slots;
      slots.reverse();
      const { 0: first, ...inner } = slots;
      const { ...last } = inner[1];
      inner[1];
      last.metadata;
    `,
    );
    const original = parsed.sourceFile.statements[0];
    assert(original !== undefined && isVariableStatement(original));
    const metadata = original.declarationList.declarations[0]?.initializer;
    const [indexed, nested] = parsed.sourceFile.statements.slice(-2);
    assert(metadata !== undefined);
    assert(indexed !== undefined && isExpressionStatement(indexed));
    assert(nested !== undefined && isExpressionStatement(nested));

    expect(selectedValue(indexed.expression)).toBeUndefined();
    expect(unreadReaches(indexed.expression, metadata)).toBe(true);
    expect(selectedValue(nested.expression)).toBeUndefined();
    expect(unreadReaches(nested.expression, metadata)).toBe(true);
  });

  it('still selects known properties of successive plain object copies', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'rest.ts',
      `
      const { ...outer } = { card: { title: 'heading' } };
      const { ...inner } = outer.card;
      inner.title;
    `,
    );
    const read = parsed.sourceFile.statements.at(-1);
    assert(read !== undefined && isExpressionStatement(read));

    expect(selectedValue(read.expression)?.getText()).toBe("'heading'");
  });

  it.each([
    {
      prefix: 'const { __proto__: { ...outer } } = { __proto__: { slots: { card } } };',
      selection: 'outer.slots',
      exact: false,
      what: 'an ambiguous prototype prefix',
    },
    {
      prefix: 'const { ...outer } = { ["__proto__"]: { card }, __proto__: null };',
      selection: 'outer.__proto__',
      exact: true,
      what: 'a proved own prototype-named field',
    },
  ])('checks alias retention from $what', ({ prefix, selection, exact }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'rest.ts',
      `
      const card = { title: 'draft' };
      ${prefix}
      const { ...inner } = ${selection};
      const label = inner.card;
      label;
    `,
    );
    const card = parsed.sourceFile.statements[0];
    const read = parsed.sourceFile.statements.at(-1);
    assert(card !== undefined && isVariableStatement(card));
    assert(read !== undefined && isExpressionStatement(read));
    const original = card.declarationList.declarations[0]?.initializer;
    assert(original !== undefined);

    expect(selectedValue(read.expression)).toBe(exact ? original : undefined);
    expect(unreadReaches(read.expression, original)).toBe(!exact);
  });
});

describe('written property names in an object rest selection', () => {
  it.each([
    {
      source: 'const { ...copy } = { "decision": "quoted" }; copy.decision;',
      selected: '"quoted"',
      what: 'a quoted own field',
    },
    {
      source: 'const { ...copy } = { 0x1: "numbered" }; copy[1];',
      selected: '"numbered"',
      what: 'a numeric own field',
    },
    {
      source: 'const { ...copy } = { ["decision"]: "computed" }; copy.decision;',
      selected: '"computed"',
      what: 'a computed own field',
    },
    {
      source: 'const { ...copy } = { __proto__: { title: "prototype" } }; copy.__proto__;',
      selected: undefined,
      what: 'a prototype initializer',
    },
    {
      source: 'const { ...copy } = { "__proto__": { title: "prototype" } }; copy.__proto__;',
      selected: undefined,
      what: 'a quoted prototype initializer',
    },
    {
      source: 'const { ...copy } = { ["__proto__"]: "own", __proto__: null }; copy.__proto__;',
      selected: '"own"',
      what: 'a computed own prototype-named field',
    },
    {
      source: 'const __proto__ = "own"; const { ...copy } = { __proto__ }; copy.__proto__;',
      selected: '"own"',
      what: 'a shorthand own prototype-named field',
    },
    {
      source: 'const { __proto__: { ...copy } } = { __proto__: { title: "prefix" } }; copy.title;',
      selected: '"prefix"',
      what: 'a prototype read before the copied field',
    },
    {
      source:
        'const { __proto__: { ...copy } } = { "__proto__": { title: "prefix" } }; copy.title;',
      selected: '"prefix"',
      what: 'a quoted prototype read before the copied field',
    },
    {
      source:
        'const { __proto__: { ...copy } } = { ...{ ["__proto__"]: { title: "spread" } }, __proto__: null, ["__proto__"]: { title: "own" } }; copy.title;',
      selected: '"own"',
      what: 'a final computed own field before the copied field',
    },
    {
      source:
        'const defaults = { title: "named" }; const alias = defaults; const { __proto__: { ...copy } } = { __proto__: alias }; copy.title;',
      selected: '"named"',
      what: 'a prototype reached through whole const aliases before the copied field',
    },
    {
      source:
        'const defaults = { title: "inherited" }; const { __proto__: { ...copy } } = { ["__proto__"]: { title: "own" }, __proto__: defaults }; copy.title;',
      selected: '"own"',
      what: 'an own field before a rest copy with a named prototype',
    },
    {
      source:
        'const defaults = { title: "old" }; defaults.title = "new"; const { __proto__: { ...copy } } = { __proto__: defaults }; copy.title;',
      selected: undefined,
      what: 'an updated named prototype before the copied field',
    },
    {
      source:
        'const { ...outer } = { __proto__: { title: "prototype" } }; const { ...copy } = outer.__proto__; copy.title;',
      selected: undefined,
      what: 'a prototype initializer across two rest copies',
    },
  ])('selects the own value for $what', ({ source, selected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'rest.ts', source);
    const read = parsed.sourceFile.statements.at(-1);
    assert(read !== undefined && isExpressionStatement(read));

    expect(selectedValue(read.expression)?.getText()).toBe(selected);
  });
});

describe('a spread in an object rest prefix', () => {
  it.each([
    {
      properties: '...{ ["__proto__"]: { card } }, __proto__: { card: { title: "other" } }',
      position: 'before',
    },
    {
      properties: '__proto__: { card: { title: "other" } }, ...{ ["__proto__"]: { card } }',
      position: 'after',
    },
  ])('keeps a possible own value from a spread $position the prototype', ({ properties }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'rest.ts',
      `
      const card = { title: 'draft' };
      const { __proto__: { ...copy } } = { ${properties} };
      copy.card;
      `,
    );
    const [original, , read] = parsed.sourceFile.statements;
    assert(original !== undefined && isVariableStatement(original));
    assert(read !== undefined && isExpressionStatement(read));
    const card = original.declarationList.declarations[0]?.initializer;
    assert(card !== undefined);

    expect(selectedValue(read.expression)).toBeUndefined();
    expect(unreadReaches(read.expression, card)).toBe(true);
  });
});

describe('object rest after an array tail', () => {
  it.each([
    {
      pattern: 'const [head, ...{ 1: ignored, ...rest }] = [leading, retained, excluded];',
      read: 'rest',
      whole: true,
    },
    {
      pattern: 'const [head, ...{ 1: ignored, ...rest }] = [...[leading], retained, excluded];',
      read: 'rest[0]',
      whole: false,
    },
    {
      pattern: 'const [head, ...rest] = [...[leading], retained, excluded];',
      read: 'rest[0]',
      whole: false,
    },
  ])('keeps the tail member selected by $read in $pattern', ({ pattern, read, whole }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'nested-rest.ts',
      `
        const leading = { label: "head" };
        const retained = { label: "kept" };
        const excluded = { label: "ignored" };
        ${pattern}
        ${read};
      `,
    );
    const expressions = parsed.sourceFile.statements;
    const leading = expressions[0];
    const retained = expressions[1];
    const excluded = expressions[2];
    const selection = expressions.at(-1);
    assert(leading !== undefined && isVariableStatement(leading));
    assert(retained !== undefined && isVariableStatement(retained));
    assert(excluded !== undefined && isVariableStatement(excluded));
    assert(selection !== undefined && isExpressionStatement(selection));
    const head = leading.declarationList.declarations[0]?.initializer;
    const member = retained.declarationList.declarations[0]?.initializer;
    const ignored = excluded.declarationList.declarations[0]?.initializer;
    assert(head !== undefined && member !== undefined && ignored !== undefined);
    const held = (value: Expression): boolean =>
      whole ? holds(selection.expression, value, true) : unreadReaches(selection.expression, value);

    expect(held(member)).toBe(true);
    expect(held(head)).toBe(false);
    expect(held(ignored)).toBe(false);
  });
});

describe('freshness at a prototype rest capture', () => {
  it.each([
    { before: 'defaults.entry = replacement;', after: '', exact: false },
    { before: '', after: 'defaults.entry = replacement;', exact: true },
  ])('checks capture with "$before" before and "$after" after', ({ before, after, exact }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'prototype-capture.ts',
      `
        const initial = { label: "before" };
        const replacement = { label: "after" };
        const defaults = { entry: initial };
        const holder = { __proto__: defaults };
        ${before}
        const { __proto__: { ...copy } } = holder;
        ${after}
        copy.entry;
      `,
    );
    const original = parsed.sourceFile.statements[0];
    const next = parsed.sourceFile.statements[1];
    const read = parsed.sourceFile.statements.at(-1);
    assert(original !== undefined && isVariableStatement(original));
    assert(next !== undefined && isVariableStatement(next));
    assert(read !== undefined && isExpressionStatement(read));
    const written = original.declarationList.declarations[0]?.initializer;
    const changed = next.declarationList.declarations[0]?.initializer;
    assert(written !== undefined && changed !== undefined);

    expect(selectedValue(read.expression)?.getText()).toBe(exact ? written.getText() : undefined);
    expect(unreadReaches(read.expression, changed)).toBe(!exact);
  });

  it('leaves a prototype that supplies its own lookup value unresolved', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'prototype-shadow.ts',
      `
        const entry = { label: "selected" };
        const defaults = { entry: { label: "default" }, ["__proto__"]: { entry } };
        const { __proto__: { ...copy } } = { __proto__: defaults };
        copy.entry;
      `,
    );
    const declaration = parsed.sourceFile.statements[0];
    const read = parsed.sourceFile.statements.at(-1);
    assert(declaration !== undefined && isVariableStatement(declaration));
    assert(read !== undefined && isExpressionStatement(read));
    const actual = declaration.declarationList.declarations[0]?.initializer;
    assert(actual !== undefined);

    expect(selectedValue(read.expression)?.getText()).toBeUndefined();
    expect(unreadReaches(read.expression, actual)).toBe(true);
  });
});
