import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changedReferences } from '../src/compiler/cross-targets.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('a bound native property definition on a fresh array', () => {
  it.each([
    { setup: '', method: '() => 1', changed: false },
    {
      setup: 'function unrelated(other, key) { other[key](); }',
      method: '() => 1',
      changed: false,
    },
    { setup: 'const labels = {}; labels[locale]();', method: '() => 1', changed: false },
    { setup: '', method: 'function () { this[name](); }', changed: true },
    {
      setup: 'function edit() { this[name](); } const selected = edit;',
      method: 'selected',
      changed: true,
    },
    { setup: 'function edit() { this.fixed(); }', method: 'edit', changed: false },
  ])('tracks the installed method $method after $setup', ({ setup, method, changed }) => {
    using api = openTypeScript();
    using module = parseModule(
      api,
      'installed.ts',
      [
        setup,
        'const receiver = []; const define = Object.defineProperty.bind(Object);',
        `define(receiver, "edit", { value: ${method} });`,
      ].join('\n'),
    );
    const last = module.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const call = last.expression;
    const receiver = call.arguments[0];
    assert(receiver !== undefined);

    expect(changedReferences(call, receiver).includes(receiver)).toBe(changed);
  });
});
