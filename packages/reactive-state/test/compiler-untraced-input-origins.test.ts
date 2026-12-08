import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableStatement,
} from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { answersOf } from '../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import type { CallFrame } from '../src/compiler/write-call-frames.ts';
import type { Callees } from '../src/compiler/write-handed-formals.ts';
import { formalBehind } from '../src/compiler/write-handed-origins.ts';
import { unmutatedFormal } from '../src/compiler/write-unmutated-formals.ts';
import { untracedAnswer } from '../src/compiler/write-untraced-answers.ts';
import { untracedArguments } from '../src/compiler/write-untraced-arguments.ts';

describe('formals of followed calls', () => {
  it.each([
    ['pop()', false],
    ['shift()', false],
    ['at(0)', true],
    ['some(showDrafts ? (label) => label === "draft" : () => false)', true],
    ['some(showDrafts ? (label) => label === "draft" : makeMatch())', false],
    ['some(showDrafts ? makeMatch() : (label) => label === "draft")', false],
    ['some(makeMatch())', false],
    ['some(showDrafts ? (label) => label === "draft" : fallback)', false],
    ['some(predicates.selected)', false],
    ['some(defaulted)', false],
    ['some(predicates.known)', true],
    ['some(options.match)', true],
    ['some(computed.match)', true],
    ['some(laterSpread.match)', false],
    ['some(laterComputed.match)', false],
    ['some(accessor.match)', false],
  ])('distinguishes reads and writes in a returned %s', (method, readonly) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'items.ts',
      [
        'type Match = (label: string) => boolean;',
        'function select(items: string[], showDrafts: boolean, fallback: Match, defaulted = () => false, defaults: { match?: Match } = {}, key = "note") {',
        '  const predicates = { selected: showDrafts ? (label: string) => label === "draft" : fallback, known: () => false };',
        '  const options = { ...defaults, match: () => false };',
        '  const computed = { ...defaults, ["match"]: () => false };',
        '  const laterSpread = { match: () => false, ...defaults };',
        '  const laterComputed = { ...defaults, match: () => false, [key]: fallback };',
        '  const accessor = { ...defaults, get match() { return fallback; } };',
        `  return items.${method};`,
        '}',
        'function makeMatch() { return (label: string) => label === "published"; }',
        'select(["draft"], false, () => false);',
      ].join('\n'),
    );
    const fn = parsed.sourceFile.statements[1];
    const invocation = parsed.sourceFile.statements.at(-1);
    assert(fn !== undefined && isFunctionDeclaration(fn));
    assert(invocation !== undefined && isExpressionStatement(invocation));
    assert(isCallExpression(invocation.expression));
    const [actual] = invocation.expression.arguments;
    const [call] = answersOf(fn);
    assert(call !== undefined && isCallExpression(call));
    const member = call.expression;
    assert(isPropertyAccessExpression(member) && isIdentifier(member.expression));

    expect(unmutatedFormal(member.expression, call, actual)).toBe(readonly);
  });

  it.each([
    { expression: 'item.length`draft`', readonly: false },
    { expression: '(item.length<string>)`draft`', readonly: false },
    { expression: '(item.length<string>)()', readonly: false },
    { expression: 'item.length !== undefined', readonly: true },
  ])('classifies a member of a callback parameter in $expression', ({ expression, readonly }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      [
        'type Label = { length<T>(parts?: TemplateStringsArray): boolean };',
        `function select(items: Label[]) { return items.some((item) => ${expression}); }`,
        'select([{ length<T>(parts?: TemplateStringsArray) { return parts !== undefined; } }]);',
      ].join('\n'),
    );
    const fn = parsed.sourceFile.statements[1];
    const invocation = parsed.sourceFile.statements.at(-1);
    assert(fn !== undefined && isFunctionDeclaration(fn));
    assert(invocation !== undefined && isExpressionStatement(invocation));
    assert(isCallExpression(invocation.expression));
    const [actual] = invocation.expression.arguments;
    const [call] = answersOf(fn);
    assert(call !== undefined && isCallExpression(call));
    const member = call.expression;
    assert(isPropertyAccessExpression(member) && isIdentifier(member.expression));

    expect(unmutatedFormal(member.expression, call, actual)).toBe(readonly);
  });

  it.each([
    { actual: 'new Set(["draft"])', readonly: true },
    { actual: '{ hits: 0, has() { this.hits += 1; return true; } }', readonly: false },
    { actual: 'options', readonly: false },
  ])('requires native method evidence for $actual', ({ actual, readonly }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'items.ts',
      [
        'function select(items: { has(label: string): boolean }) { return items.has("draft"); }',
        `select(${actual});`,
      ].join('\n'),
    );
    const [fn, invocation] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    assert(invocation !== undefined && isExpressionStatement(invocation));
    assert(isCallExpression(invocation.expression));
    const [value] = invocation.expression.arguments;
    const [call] = answersOf(fn);
    assert(call !== undefined && isCallExpression(call));
    const member = call.expression;
    assert(isPropertyAccessExpression(member) && isIdentifier(member.expression));

    expect(unmutatedFormal(member.expression, call, value)).toBe(readonly);
  });

  it('follows a recursive answer again when its member is read', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'items.ts',
      [
        'function wrap(item: unknown) {',
        '  return flag ? wrap(item).label : { label: item };',
        '}',
        'function read(original: unknown) { return wrap(original); }',
      ].join('\n'),
    );
    const [wrap, read] = parsed.sourceFile.statements;
    assert(wrap !== undefined && isFunctionDeclaration(wrap));
    assert(read !== undefined && isFunctionDeclaration(read));
    const [value] = answersOf(read);
    assert(value !== undefined);
    const callees: Callees = {
      functionsOf: () => ({ functions: [wrap], unread: false }),
      classesOf: () => [],
      classesAlone: () => false,
      replacedOn: () => false,
      nativeShadowed: () => false,
      givenOn: vi.fn<Callees['givenOn']>(),
      nativePathOf: vi.fn<Callees['nativePathOf']>(),
      nativeOpen: () => false,
    };

    expect(formalBehind(value, false, callees)).toBe(true);
  });

  it('indexes whole const aliases once across repeated formal proofs', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      `function count(items: readonly string[]) {
        const visible = items;
        const drafts = visible;
        const labelled = drafts;
        const listing = labelled;
        return listing.length;
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const declarations =
      fn.body?.statements.flatMap((statement) =>
        isVariableStatement(statement) ? [statement.declarationList] : [],
      ) ?? [];
    const formal = declarations[0]?.declarations[0]?.initializer;
    const [answer] = answersOf(fn);
    assert(formal !== undefined && isIdentifier(formal) && answer !== undefined);
    const checks = declarations.map((declaration) => vi.spyOn(declaration, 'getText'));

    expect(unmutatedFormal(formal, answer)).toBe(true);

    const inspected = checks.map((check) => check.mock.calls.length);

    expect(unmutatedFormal(formal, answer)).toBe(true);
    expect(checks.map((check) => check.mock.calls.length)).toStrictEqual(inspected);
  });
});

describe('inputs of calls with untraced answers', () => {
  it.each([
    { operation: '[items[0]] = [original]', wanted: 'original' },
    {
      operation: '({ label: items[0], other: ignored } = { label: original, other: separate })',
      wanted: 'original',
    },
    { operation: '[items[0] = original] = [123]', wanted: '123', excluded: 'original' },
    { operation: '[[items[0]] = [original]] = [[123]]', wanted: '123', excluded: 'original' },
    { operation: '[[items[0]] = [original]] = []', wanted: 'original' },
    {
      operation:
        '({ source: { label: items[0] } = { label: original } } = { source: { label: 123 } })',
      wanted: '123',
      excluded: 'original',
    },
    { operation: 'for ([items[0] = original] of [[]]) {}', wanted: 'original' },
    { operation: '[, ...items[0]] = [separate, original]', wanted: 'original' },
    { operation: '[items[0]] = source', wanted: 'source' },
  ])('keeps the source selected by $operation', ({ operation, wanted, excluded = 'separate' }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      `const items = []; const sibling = []; [sibling[0]] = [separate]; ${operation}; show(items);`,
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );
    const values = untracedArguments(statement.expression, false).values.map(({ value }) =>
      value.getText(),
    );

    expect(values).toContain(wanted);
    expect(values).not.toContain(excluded);
  });

  it.each([
    { operation: 'Object.assign(items, { 0: published })', copied: true },
    { operation: '(noop(), Object.assign)(items, { 0: published })', copied: true },
    {
      operation: '(noop(), copy)(items, { 0: published })',
      prefix: 'const copy = Object.assign;',
      copied: true,
    },
    {
      operation: '(noop(), Object.assign)(items, { 0: published })',
      prefix: 'const Object = { assign() {} };',
      copied: false,
    },
    { operation: 'Object.assign.call(null, items, { 0: published })', copied: true },
    { operation: 'Reflect.apply(Object.assign, null, [items, { 0: published }])', copied: true },
    { operation: 'Object.assign(items, ...otherSources, { 0: published })', copied: true },
    {
      operation: 'copy(items, { 0: published })',
      prefix: 'const copy = Object.assign;',
      copied: true,
    },
    {
      operation: 'Object.assign(items, { 0: published })',
      prefix: 'const Object = { assign() {} };',
      copied: false,
    },
  ])(
    'retains a possible copied source for $operation with $prefix',
    ({ operation, prefix = '', copied }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'labels.ts',
        `${prefix} const items = []; ${operation}; show(items);`,
      );
      const statement = parsed.sourceFile.statements.at(-1);
      assert(
        statement !== undefined &&
          isExpressionStatement(statement) &&
          isCallExpression(statement.expression),
      );
      const values = untracedArguments(statement.expression, false).values;

      expect(values.some(({ value }) => value.getText() === '{ 0: published }')).toBe(copied);
    },
  );

  it('keeps the value put in a collection by the directly returned fill call', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'labels.ts', 'show(["draft"].fill(published));');
    const [statement] = parsed.sourceFile.statements;
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );

    const values = untracedArguments(statement.expression, false).values;

    expect(values.map(({ value }) => value.getText())).toContain('published');
  });

  it.each([
    { source: 'show(new WeakSet([published]));', follows: true },
    { source: 'class WeakSet {} show(new WeakSet([published]));', follows: false },
  ])(
    'selects the native collection input only when unshadowed in $source',
    ({ source, follows }) => {
      using api = openTypeScript();
      using parsed = parseModule(api, 'labels.ts', source);
      const statement = parsed.sourceFile.statements.at(-1);
      assert(
        statement !== undefined &&
          isExpressionStatement(statement) &&
          isCallExpression(statement.expression),
      );
      const values = untracedArguments(statement.expression, false).values;

      expect(values.some(({ value }) => value.getText() === '[published]')).toBe(follows);
    },
  );

  it.each(['...([] as const), published', '...[published], startIndex', '...items, published'])(
    'keeps the possible fill value from %s',
    (spread) => {
      using api = openTypeScript();
      using parsed = parseModule(api, 'labels.ts', `show([0].fill(${spread}));`);
      const statement = parsed.sourceFile.statements[0];
      assert(
        statement !== undefined &&
          isExpressionStatement(statement) &&
          isCallExpression(statement.expression),
      );
      const values = untracedArguments(statement.expression, false).values;
      const text = values.map(({ value }) => value.getText());

      expect(text).toContain('published');
      expect(text).not.toContain('startIndex');
    },
  );

  it.each([
    {
      source: 'show({ fill(_slot, value) { return value; } }.fill(...[0, published]));',
      input: '[0, published]',
      kept: true,
    },
    {
      source: 'show({ fill(_slot, value) { return value; } }.fill(0, published));',
      input: 'published',
      kept: true,
    },
    { source: 'show(choices.fill(...items, published));', input: 'published', kept: true },
    {
      source: 'const labels = [0]; labels.fill = choose; show(labels.fill(0, published));',
      input: 'published',
      kept: true,
    },
    {
      source: 'const source = [0]; const labels = source; show(labels.fill(0, startIndex));',
      input: 'startIndex',
      kept: false,
    },
  ])('tracks possible fill inputs in $source', ({ source, input, kept }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'labels.ts', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );
    const values = untracedArguments(statement.expression, false).values;

    expect(values.some(({ value }) => value.getText() === input)).toBe(kept);
  });

  it.each([
    {
      source:
        'const labels = new Map(); Map.prototype.set.call(labels, key, published); show(labels);',
      expected: ['key', 'published'],
    },
    {
      source:
        'const labels = new Map(); Reflect.apply(Map.prototype.set, labels, [key, published]); show(labels);',
      expected: ['key', 'published'],
    },
    {
      source:
        'const labels = new Set(); const add = Set.prototype.add; add.apply(labels, [published]); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = [0]; Array.prototype.fill.call(labels, published, startIndex); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = [0]; Array.prototype.fill.call(labels, ...[published], startIndex); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = [0]; Array.prototype.push.call(labels, ...entries, published); show(labels);',
      expected: ['entries', 'published'],
    },
    {
      source:
        'const labels = [0]; Array.prototype.splice.call(labels, startIndex, deleteCount); show(labels);',
      expected: [],
    },
    {
      source:
        'const labels = [0]; Reflect.apply(Array.prototype.splice, labels, [startIndex, deleteCount, published]); show(labels);',
      expected: ['published'],
    },
    {
      source: 'const labels = [0]; Array.prototype.splice.apply(labels, entries); show(labels);',
      expected: ['entries'],
    },
    {
      source:
        'const labels = [0]; Array.prototype.splice.call(labels, startIndex, ...entries, published); show(labels);',
      expected: ['entries', 'published'],
    },
    {
      source:
        'const labels = [0]; Array.prototype.splice.call(labels, ...[startIndex, deleteCount], published); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = [0]; labels.splice(startIndex, deleteCount, published); show(labels);',
      expected: ['published'],
    },
    {
      source: 'const labels = [0]; labels.splice(startIndex, ...entries, published); show(labels);',
      expected: ['entries', 'published'],
    },
    {
      source:
        'const labels = { splice(start, count) { this.range = [start, count]; } }; labels.splice(startIndex, deleteCount); show(labels);',
      expected: ['deleteCount', 'startIndex'],
    },
    {
      source:
        'const labels = [0]; labels.splice = function (start, count) { this.push(start, count); return []; }; labels.splice(startIndex, deleteCount); show(labels);',
      expected: ['deleteCount', 'startIndex'],
    },
    {
      source:
        'const labels = new Map(); Reflect.apply(Map.prototype.set, labels, entries); show(labels);',
      expected: ['entries'],
    },
    {
      source: 'show(Reflect.apply(Map.prototype.set, new Map(), [key, published]));',
      expected: ['key', 'published'],
    },
    {
      source:
        'const labels = new Map(); const other = new Map(); Map.prototype.set.call(other, key, published); show(labels);',
      expected: [],
    },
    {
      source:
        'const labels = new Map(); const Reflect = { apply() {} }; Reflect.apply(Map.prototype.set, labels, [key, published]); show(labels);',
      expected: [],
    },
    {
      source:
        'const Map = { prototype: { set() {} } }; const labels = {}; Map.prototype.set.call(labels, key, published); show(labels);',
      expected: [],
    },
    {
      source: 'const labels = new Map(); Map.prototype.get.call(labels, key); show(labels);',
      expected: [],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(labels); append(published); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = []; const append = labels.push.bind(labels); append(published); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = new Map(); const put = labels.set.bind(labels, key); put(published, startIndex); show(labels);',
      expected: ['key', 'published'],
    },
    {
      source:
        'const labels = []; labels.push = function () {}; const append = labels.push.bind(labels); append(published); show(labels);',
      expected: [],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.unshift.bind(labels, published); const again = append.bind([], key); again(); show(labels);',
      expected: ['key', 'published'],
    },
    {
      source:
        'const labels = new Map(); const put = Map.prototype.set.bind(labels, key); const alias = put; alias(published, startIndex); show(labels);',
      expected: ['key', 'published'],
    },
    {
      source:
        'const labels = [0]; const insert = Array.prototype.splice.bind(labels, startIndex); insert(deleteCount, published); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = [0]; const fill = Array.prototype.fill.bind(labels, published); fill(startIndex); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = new Set(); const add = Set.prototype.add.bind(labels); show(add(published));',
      expected: ['published'],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(...[labels, key]); append(published); show(labels);',
      expected: ['key', 'published'],
    },
    {
      source:
        'const first = []; const labels = []; const args: [string[]] = [first]; args[0] = labels; const append = Array.prototype.push.bind(...args); append(published); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const first = new Map(); const labels = new Map(entries); const args = [first]; args[0] = labels; const put = Map.prototype.set.bind(...args); show(put(key, published));',
      expected: ['entries', 'key', 'published'],
    },
    {
      source:
        'const labels = [0]; const insert = Array.prototype.splice.bind(labels, ...[startIndex, deleteCount, ...entries]); insert(published); show(labels);',
      expected: ['entries', 'published'],
    },
    {
      source:
        'const labels = [0]; const controls = [startIndex, deleteCount]; const insert = Array.prototype.splice.bind(labels, ...[...controls, ...entries, ...controls]); insert(published); show(labels);',
      expected: ['deleteCount', 'entries', 'published', 'startIndex'],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(labels, ...entries); append(published); show(labels);',
      expected: ['entries', 'published'],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(labels); append.call([], published); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(labels); append.call(...[[], published]); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(labels, key); append.apply([], [published]); show(labels);',
      expected: ['key', 'published'],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(labels); append.apply([], entries); show(labels);',
      expected: ['entries'],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(labels); Reflect.apply(append, [], [published]); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = [0]; const fill = Array.prototype.fill.bind(labels, published); fill.apply([], entries); show(labels);',
      expected: ['published'],
    },
    {
      source:
        'const labels = []; const other = []; const append = Array.prototype.push.bind(labels); append.call(other, published); show(other);',
      expected: [],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(labels); append.call = () => {}; append.call([], published); show(labels);',
      expected: [],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind([], published); append(key); show(labels);',
      expected: [],
    },
    {
      source:
        'const labels = []; const append = Array.prototype.push.bind(labels, published); show(labels);',
      expected: [],
    },
    {
      source:
        'const labels = []; const Array = { prototype: { push() {} } }; const append = Array.prototype.push.bind(labels); append(published); show(labels);',
      expected: [],
    },
  ])('tracks written inputs of a collection mutation in $source', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'labels.ts', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );
    const values = untracedArguments(statement.expression, false).values;
    const inputs = values
      .map(({ value }) => value.getText())
      .filter((value) =>
        ['deleteCount', 'entries', 'key', 'published', 'startIndex'].includes(value),
      );

    expect([...new Set(inputs)].toSorted((left, right) => left.localeCompare(right))).toStrictEqual(
      expected,
    );
  });

  it.each([
    { code: 'let [alias] = [[]]; alias = items; alias.push(published);', kept: true },
    { code: 'let { bucket: alias } = slots; alias = items; alias.push(published);', kept: true },
    { code: 'let [alias, other] = [[], []]; alias = items; other.push(published);', kept: false },
    {
      code: 'let [alias] = [[]]; alias = items; { const alias = []; alias.push(published); }',
      kept: false,
    },
  ])('tracks assignments to a single pattern binding in $code', ({ code, kept }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'list.ts', `const items = []; ${code} show(items);`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const values = untracedArguments(last.expression, false).values;

    expect(values.some(({ value }) => value.getText() === 'published')).toBe(kept);
  });

  it.each([
    { declarations: 'const [first, second] = [items, items];', kept: true },
    { declarations: 'const [first, second] = [items, spare];', kept: false },
    { declarations: 'const { a: first, b: second } = { a: items, b: items };', kept: true },
    {
      declarations:
        'const pair = { nested: [items, spare] }; const { nested: [first, second] } = pair;',
      kept: false,
    },
    { declarations: 'let first; const second = items; [first] = [items];', kept: true },
  ])('retains shared collection writes across $declarations', ({ declarations, kept }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'collections.ts',
      `const items = []; const spare = []; ${declarations} second.push(published); show(first);`,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const values = untracedArguments(last.expression, false).values;

    expect(values.some(({ value }) => value.getText() === 'published')).toBe(kept);
  });

  it('reuses derived mutation inputs for another read of the same declaration', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      'let labels = ["draft"]; const shown = labels; shown.push(published); display(labels);',
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );
    const traversals = vi.spyOn(parsed.sourceFile, 'forEachChild');
    const first = untracedArguments(statement.expression, false);
    const collected = traversals.mock.calls.length;
    const second = untracedArguments(statement.expression, false);

    expect(first.values.map(({ value }) => value.getText())).toContain('published');
    expect(second).toStrictEqual(first);
    expect(traversals).toHaveBeenCalledTimes(collected);
  });

  it('indexes a chain of collection aliases while retaining its written inputs', () => {
    using api = openTypeScript();
    const length = 24;
    const aliases = Array.from(
      { length },
      (_, index) => `const labels${index + 1} = labels${index};`,
    );
    using parsed = parseModule(
      api,
      'labels.ts',
      [
        'let labels0 = ["draft"];',
        ...aliases,
        `labels${length}.push("published");`,
        `labels0 = labels${length};`,
        'labels0[0] = "reviewed";',
        '{ const labels0 = []; labels0.push("separate"); }',
        `display(labels${length});`,
      ].join('\n'),
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );
    const traversals = vi.spyOn(parsed.sourceFile, 'forEachChild');
    const result = untracedArguments(statement.expression, false);
    const values = result.values.map(({ value }) => value.getText());

    expect(values).toContain('"published"');
    expect(values).toContain('"reviewed"');
    expect(values).not.toContain('"separate"');
    expect(traversals.mock.calls.length).toBeLessThan(length);
  });

  it('keeps a derived write on a parameter in its own scope', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      [
        'const labels: string[] = []; labels.push("outside");',
        'function render(labels: string[]) {',
        '  const current = labels; current.push("inside"); display(labels);',
        '}',
      ].join('\n'),
    );
    const fn = parsed.sourceFile.statements.at(-1);
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const statement = fn.body?.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );

    const values = untracedArguments(statement.expression, false).values;

    expect(values.map(({ value }) => value.getText())).toStrictEqual(['labels', '"inside"']);
  });

  it('follows the same callback body in each frame holding its input', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      [
        'function relay(label: unknown) {',
        '  function callback() { return label; }',
        '  show(label, callback);',
        '  relay(callback);',
        '}',
        'relay(originalLabel);',
      ].join('\n'),
    );
    const [relay, usage] = parsed.sourceFile.statements;
    assert(relay !== undefined && isFunctionDeclaration(relay));
    assert(
      usage !== undefined && isExpressionStatement(usage) && isCallExpression(usage.expression),
    );
    const [show, again] =
      relay.body?.statements.flatMap((statement) => {
        return isExpressionStatement(statement) && isCallExpression(statement.expression)
          ? [statement.expression]
          : [];
      }) ?? [];
    assert(show !== undefined && again !== undefined);
    const outer: CallFrame = {
      fn: relay,
      call: { call: usage.expression, borrowed: false },
      held: () => [],
    };
    const inner: CallFrame = {
      fn: relay,
      call: { call: again, borrowed: false },
      held: () => [],
      outer,
    };

    const values = untracedArguments(show, false, inner).values;

    expect(values.map(({ value }) => value.getText())).toContain('originalLabel');
  });
});

describe('an answer reassigned after destructuring', () => {
  it.each([
    {
      what: 'a callback parameter',
      prefix: '',
      formals: 'read: (value: string) => string, ',
      unknown: true,
    },
    {
      what: 'a known helper',
      prefix: 'function read(value: string) { return value; }',
      formals: '',
      unknown: false,
    },
  ])('finds whether the new value is from $what', ({ prefix, formals, unknown }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      `${prefix} function render(${formals}label: string) {
        let [result] = ['draft'];
        result = read(label);
        return result;
      }`,
    );
    const fn = parsed.sourceFile.statements.at(-1);
    assert(fn !== undefined && isFunctionDeclaration(fn));

    expect(untracedAnswer(fn, answersOf(fn))).toBe(unknown);
  });
});

describe('a selected answer taken apart by a pattern', () => {
  it.each([
    {
      what: 'an object field',
      body: 'const { result } = { result: read(label) }; return result;',
      unknown: true,
    },
    {
      what: 'an array entry',
      body: 'const [result] = [read(label)]; return result;',
      unknown: true,
    },
    {
      what: 'a nested default',
      body: 'const { box: { result } = { result: read(label) } } = {}; return result;',
      unknown: true,
    },
    {
      what: 'a patterned assignment',
      body: 'let result = "draft"; ({ result } = { result: read(label) }); return result;',
      unknown: true,
    },
    {
      what: 'an unrelated field',
      body: 'const { result } = { result: "draft", other: read(label) }; return result;',
      unknown: false,
    },
    {
      what: 'a written native receiver',
      body: 'const { items } = { items: [label] }; return items.at(0);',
      unknown: false,
    },
    {
      what: 'a native default on an unread receiver',
      body: 'const { items = [label] } = source(); return items.at(0);',
      unknown: true,
    },
  ])('checks the selected origin through $what', ({ body, unknown }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      `function render(read: (value: string) => string, label: string, source: () => { items?: string[] }) { ${body} }`,
    );
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));

    expect(untracedAnswer(fn, answersOf(fn))).toBe(unknown);
  });
});

describe('complete callable alternatives in an answer', () => {
  it.each([
    { target: 'flag ? written : read', answer: 'selected(label)', unknown: true },
    { target: 'flag ? imported : read', answer: 'selected(label)', unknown: true },
    { target: 'flag ? written : read', answer: 'selected.call(null, label)', unknown: true },
    {
      target: 'flag ? written : read',
      answer: 'Reflect.apply(selected, null, [label])',
      unknown: true,
    },
    { target: 'flag ? written : read', answer: `selected\`word \${label}\``, unknown: true },
    { target: 'flag ? imported : written', answer: 'selected(label)', unknown: false },
    { target: 'flag ? imported : written', answer: `selected\`word \${label}\``, unknown: false },
    { target: 'flag ? written : read', answer: '[label].map(selected)', unknown: true },
    { target: 'flag ? written : read', answer: 'selected(label).then(written)', unknown: true },
  ])('checks $answer for $target', ({ target, answer, unknown }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'source-choices.ts',
      [
        "import { imported } from './format.ts';",
        "async function written() { return 'draft'; }",
        `function render(read, label, flag) { const selected = ${target}; return ${answer}; }`,
      ].join('\n'),
    );
    const fn = parsed.sourceFile.statements.at(-1);
    assert(fn !== undefined && isFunctionDeclaration(fn));

    expect(untracedAnswer(fn, answersOf(fn))).toBe(unknown);
  });
});

describe('a tagged answer with possible callable sources', () => {
  it.each([
    { tag: '(flag ? written : makeTag())', unknown: true },
    { tag: '(flag ? written : fallback)', unknown: false },
    { tag: 'imported', unknown: false },
    { tag: 'String.raw', unknown: false },
  ])(
    'keeps the conservative origin for a tag selected as $tag where needed',
    ({ tag, unknown }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'labels.ts',
        `import { imported } from './tag.ts';
       function written() { return 'written'; }
       function fallback() { return 'fallback'; }
       function makeTag() { return (_pieces: TemplateStringsArray, label: string) => label; }
       function render(flag: boolean, label: string) { return ${tag}\`\${label}\`; }`,
      );
      const fn = parsed.sourceFile.statements.at(-1);
      assert(fn !== undefined && isFunctionDeclaration(fn));

      expect(untracedAnswer(fn, answersOf(fn))).toBe(unknown);
    },
  );
});

describe('payloads inserted by a collection spread', () => {
  it.each([
    {
      insert: 'items.splice(...[startIndex, deleteCount, ...entries, published]);',
      kept: ['entries', 'published'],
      absent: ['startIndex', 'deleteCount', '[startIndex, deleteCount, ...entries, published]'],
    },
    {
      insert:
        'const controls = [startIndex, deleteCount] as const; items.splice(...[...controls, ...entries, ...controls]);',
      kept: ['entries', 'startIndex', 'deleteCount'],
    },
    {
      insert:
        'const controls = [startIndex, deleteCount] as const; items.splice(...[...controls, ...entries, published]);',
      kept: ['entries', 'published'],
      absent: ['controls', 'startIndex', 'deleteCount'],
    },
    {
      insert: 'const entries = []; entries.push(published); items.push(...[...entries]);',
      kept: ['entries', 'published'],
    },
    {
      insert: 'const entries = []; entries.push(published); items.push(...[entries]);',
      kept: ['entries', 'published'],
    },
    { insert: 'items.push(...[published]);', kept: ['published'] },
    {
      insert: 'items.unshift(...[[nested], ...[published]]);',
      kept: ['[nested]', 'published'],
      absent: ['nested'],
    },
    {
      insert: 'const entries = flag ? [published] : []; items.push(...entries);',
      kept: ['entries', 'published'],
    },
    {
      insert: 'items.push(...entries, published);',
      kept: ['entries', 'published'],
    },
    {
      insert: 'items.splice(...[startIndex, deleteCount], ...entries, ...[published]);',
      kept: ['entries', 'published'],
      absent: ['deleteCount', 'startIndex'],
    },
    {
      insert: 'items.fill(...[published, startIndex]);',
      kept: ['published'],
      absent: ['startIndex'],
    },
  ])('retains only possible inserted values for $insert', ({ insert, kept, absent = [] }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'collections.ts', `const items = [0]; ${insert} show(items);`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    const values = untracedArguments(last.expression, false).values.map(({ value }) =>
      value.getText(),
    );

    expect(values).toStrictEqual(expect.arrayContaining(kept));
    expect(values.filter((value) => absent.includes(value))).toStrictEqual([]);
  });
});
