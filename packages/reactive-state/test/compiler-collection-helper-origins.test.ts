import { isCallExpression, isExpressionStatement, isFunctionDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { untracedArguments } from '../src/compiler/write-untraced-arguments.ts';

describe('collection writes through a source helper', () => {
  it.each([
    {
      what: 'a captured value',
      helper: 'function populate(list: string[]) { list.push(original); }',
      calls: 'populate(items);',
    },
    {
      what: 'an actual on this collection’s call frame',
      helper: 'function populate(list: string[], payload: string) { list.push(payload); }',
      calls: 'populate(items, original); populate(sibling, separate);',
    },
    {
      what: 'an actual relayed through two helpers',
      helper: `function store(list: string[], payload: string) { list.push(payload); }
               function populate(list: string[], payload: string) { store(list, payload); }`,
      calls: 'populate(items, original); populate(sibling, separate);',
    },
    {
      what: 'an argument passed through a local alias and retained by a second invocation',
      helper: `const store = (list: string[], payload: string) => { list.push(payload); };
               const populate = (list: string[], payload: string) => { store(list, payload); };`,
      calls: `const alias = items;
              populate(alias, original); populate(items, 'earlier'); populate(sibling, separate);`,
      also: ["'earlier'"],
    },
    {
      what: 'a forwarded value of a helper with a recursive branch',
      helper: `function populate(list: string[], payload: string, fallback: string, again: boolean) {
        if (again) populate(list, fallback, payload, false);
        else list.push(payload);
      }`,
      calls:
        "populate(items, 'draft', original, true); populate(sibling, separate, separate, true);",
    },
    {
      what: 'only the invocation that writes, beside a generator that was created but never run',
      helper: `function populate(list: string[]) { list.push(original); }
               function* later(list: string[]) { list.push(separate); yield 1; }`,
      calls: 'populate(items); later(items);',
    },
  ])('retains $what', ({ helper, calls, also = [] }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      `function render(original: string, separate: string, read: (list: string[]) => string) {
        ${helper}
        const items: string[] = [];
        const sibling: string[] = [];
        ${calls}
        read(items);
      }`,
    );
    const render = parsed.sourceFile.statements[0];
    assert(render !== undefined && isFunctionDeclaration(render));
    const statement = render.body?.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );

    const texts = untracedArguments(statement.expression, false).values.map(({ value }) =>
      value.getText(),
    );

    expect(texts).toStrictEqual(expect.arrayContaining(['original', ...also]));
    expect(texts).not.toContain('separate');
  });
});
