import { isClassDeclaration, isExpressionStatement, type Node } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { accessorExecutions } from '../src/compiler/array-accessor-execution.ts';
import { memberEntries } from '../src/compiler/class-member-entries.ts';
import { hasUnknownMethods, unknownMethod } from '../src/compiler/method-uncertainty.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('evaluating member declarations', () => {
  it('evaluates object method and accessor keys when the object is created', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'names.ts',
      `
      const fields = {
        [methodName()]() { later(); },
        get [getterName()]() { return later(); },
        set [setterName()](value) { later(value); },
      };
      dispatch();
      const after = { [afterName()]() {} };
    `,
    );
    const dispatch = parsed.sourceFile.statements[1];
    assert(dispatch !== undefined && isExpressionStatement(dispatch));
    const reached = accessorExecutions(parsed.sourceFile, dispatch.expression, parsed.sourceFile);

    expect(
      [...reached.keys()]
        .map((call) => call.expression.getText())
        .toSorted((left, right) => left.localeCompare(right)),
    ).toStrictEqual(['getterName', 'methodName', 'setterName']);
  });

  it.each([
    { before: 'get [key]() { return callback; }', unknown: true },
    { before: 'set [key](value: unknown) {}', unknown: false },
    { before: 'abstract get [key](): unknown;', unknown: false },
  ])(
    'keeps runtime getters that may pair with a class setter after $before',
    ({ before, unknown }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'pair.ts',
        `abstract class Card { ${before} set run(value: unknown) {} }`,
      );
      const card = parsed.sourceFile.statements[0];
      assert(card !== undefined && isClassDeclaration(card));
      const methods = new Map<string, Node | readonly Node[]>();
      memberEntries(card, methods, { statics: false, fields: false });

      expect(unknownMethod(methods, 'run')).toBe(unknown);
    },
  );

  it('records class method implementations and skips erased signatures and accessors', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'entries.ts',
      `
      abstract class Card {
        abstract render(): string;
        abstract get title(): string;
        abstract set title(value: string);
        show(title: string): void;
        show(title: string) { publish(title); }
      }
    `,
    );
    const card = parsed.sourceFile.statements[0];
    assert(card !== undefined && isClassDeclaration(card));
    const methods = new Map<string, Node | readonly Node[]>();
    memberEntries(card, methods, { statics: false, fields: false });

    expect([...methods.keys()]).toStrictEqual(['show']);
    expect(methods.get('show')).toBe(card.members.at(-1));
    expect(hasUnknownMethods(methods)).toBe(false);
  });
});
