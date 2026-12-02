import {
  isExpressionStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isReturnStatement,
  type Node,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { eventAssignedAnswers } from '../src/compiler/event-assigned-receivers.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { implicitReturnedArgument } from '../src/compiler/write-implicit-argument-returns.ts';

describe('the original value of an implicit arguments slot', () => {
  it.each([
    { before: '', index: 0 },
    { before: 'arguments = [replacement];', index: undefined },
    { before: 'arguments[0] = replacement;', index: undefined },
    { before: 'delete arguments[0];', index: undefined },
    { before: 'const copy = arguments; copy[0] = replacement;', index: undefined },
    { before: 'Object.assign(arguments, { 0: replacement });', index: undefined },
    { before: 'arguments[dynamicIndex] = replacement;', index: undefined },
    { before: 'arguments[1] = replacement;', index: 0 },
    { before: "Object.assign(arguments[0], { label: 'updated' });", index: 0 },
    {
      before: "const items = { [arguments[0] = 'updated']() {} };",
      index: undefined,
    },
    {
      before: "class Item { [arguments[0] = 'updated']() {} }",
      index: undefined,
    },
    {
      before: "const items = { read() { arguments[0] = 'local'; } };",
      index: 0,
    },
    {
      before: 'function nested(value) { arguments[0] = value; } nested(replacement);',
      index: 0,
    },
  ])('accounts for possible writes in $before', ({ before, index }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'arguments.ts',
      `function read(original) { ${before} return arguments; }`,
    );
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const returned = fn.body?.statements.at(-1);
    assert(returned !== undefined && isReturnStatement(returned));
    const name = returned.expression;
    assert(name !== undefined && isIdentifier(name));

    expect(implicitReturnedArgument(fn, name, ['0'])?.index).toBe(index);
  });
});

describe('a loop over objects held beside a spread', () => {
  it.each([
    {
      initializer: "[new Event('old'), ...tail]",
      before: "events[0] = new Event('current');",
      wanted: ['current'],
    },
    {
      initializer: "[new Event('first'), new Event('old'), ...tail]",
      before: "events[1] = new Event('current');",
      wanted: ['first', 'current'],
    },
    {
      initializer: "[new Event('first'), new Event('old'), ...tail]",
      before: "const copy = events; copy[1] = new Event('current');",
      iterable: 'copy',
      wanted: ['first', 'current'],
    },
    {
      initializer: "[new Event('initial'), ...tail]",
      before: "events[4] = new Event('added');",
      wanted: ['initial', 'added'],
    },
    {
      initializer: "[new Event('initial'), ...tail]",
      before: "events[dynamicIndex] = new Event('unknown');",
      wanted: ['initial', 'unknown'],
    },
  ])('uses the slot write in $before', ({ before, initializer, iterable = 'events', wanted }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'event.ts',
      `const events = ${initializer}; ${before} for (const each of ${iterable}) each;`,
    );
    const loop: Node | undefined = parsed.sourceFile.statements.at(-1);
    assert(loop !== undefined && isForOfStatement(loop) && isExpressionStatement(loop.statement));
    const name = loop.statement.expression;
    assert(isIdentifier(name));
    const values = eventAssignedAnswers(name)
      .filter((answer) => isNewExpression(answer))
      .map((answer) => answer.getText());

    expect(new Set(values)).toStrictEqual(new Set(wanted.map((event) => `new Event('${event}')`)));
  });
});
