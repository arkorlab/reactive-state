import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { answersOf } from '../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import type { CallFrame } from '../src/compiler/write-call-frames.ts';
import type { Callees } from '../src/compiler/write-handed-formals.ts';
import { formalBehind } from '../src/compiler/write-handed-origins.ts';
import { unmutatedFormal } from '../src/compiler/write-unmutated-formals.ts';
import { untracedArguments } from '../src/compiler/write-untraced-arguments.ts';

describe('formals of followed calls', () => {
  it.each([
    ['pop()', false],
    ['shift()', false],
    ['at(0)', true],
  ])('distinguishes reads and writes in a returned %s', (method, readonly) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'items.ts',
      `function select(items: string[]) { return items.${method}; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [call] = answersOf(fn);
    assert(call !== undefined && isCallExpression(call));
    const member = call.expression;
    assert(isPropertyAccessExpression(member) && isIdentifier(member.expression));

    expect(unmutatedFormal(member.expression, call)).toBe(readonly);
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
});

describe('inputs of calls with untraced answers', () => {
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
