import { isClassDeclaration, isExpressionStatement, type Node } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { accessorExecutions } from '../src/compiler/array-accessor-execution.ts';
import { memberEntries } from '../src/compiler/class-member-entries.ts';
import {
  combinedUncertainty,
  hasUnknownMethods,
  unknownMethod,
} from '../src/compiler/method-uncertainty.ts';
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

  it.each([
    { value: 'useDraft ? function () { return "draft"; } : makeRun()', unknown: true, bodies: 1 },
    { value: 'makeRun()', unknown: true, bodies: 0 },
    { value: 'outside', unknown: true, bodies: 0 },
    { value: 'useDraft ? outside : function () { return "own"; }', unknown: true, bodies: 1 },
    { value: 'useDraft ? () => this.label : function () {}', unknown: false, bodies: 2 },
    { value: 'useDraft ? function () { return "draft"; } : published', unknown: true, bodies: 1 },
    {
      value: 'useDraft ? function () { return "draft"; } : function () { return "published"; }',
      unknown: false,
      bodies: 2,
    },
    { value: '"draft"', unknown: false, bodies: undefined },
  ])('keeps the available method bodies and certainty of $value', ({ value, unknown, bodies }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      [
        'import { published } from "./labels";',
        'const outside = () => "external";',
        'declare const useDraft: boolean;',
        'function makeRun() { return function () { return "published"; }; }',
        'class Base { run() { return "base"; } keep() { return "known"; } }',
        `class Card extends Base { run = ${value}; }`,
      ].join('\n'),
    );
    const base = parsed.sourceFile.statements.at(-2);
    const card = parsed.sourceFile.statements.at(-1);
    assert(base !== undefined && isClassDeclaration(base));
    assert(card !== undefined && isClassDeclaration(card));
    const methods = new Map<string, Node | readonly Node[]>();
    memberEntries(base, methods, { statics: false, fields: false });
    memberEntries(card, methods, { statics: false, fields: true });
    const entry = methods.get('run');

    expect(unknownMethod(methods, 'run')).toBe(unknown);
    expect(unknownMethod(methods, 'keep')).toBe(false);
    expect(unknownMethod(methods, 'missing')).toBe(false);
    expect(Array.isArray(entry) ? entry.length : undefined).toBe(bodies);

    const combined = new Map(methods);
    combinedUncertainty(combined, [methods, new Map()]);

    expect(unknownMethod(combined, 'run')).toBe(unknown);
    expect(unknownMethod(combined, 'missing')).toBe(false);
  });

  it.each([
    { entry: 'get run() { return makeRun(); }', wildcard: false },
    { entry: '[name] = makeRun();', wildcard: true },
  ])(
    'widens unrelated names only when the entry key is unknown in $entry',
    ({ entry, wildcard }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'unknown.ts',
        [
          'declare const name: string;',
          'function makeRun() { return () => "published"; }',
          `class Card { ${entry} }`,
        ].join('\n'),
      );
      const card = parsed.sourceFile.statements.at(-1);
      assert(card !== undefined && isClassDeclaration(card));
      const methods = new Map<string, Node | readonly Node[]>();
      memberEntries(card, methods, { statics: false, fields: wildcard });

      expect(unknownMethod(methods, 'run')).toBe(true);
      expect(unknownMethod(methods, 'missing')).toBe(wildcard);
    },
  );

  it('clears named uncertainty after a definite field overwrites its inherited value', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'overwrite.ts',
      [
        'function makeRun() { return () => "published"; }',
        'class Base { run = makeRun(); }',
        'class Card extends Base { run = () => "draft"; }',
      ].join('\n'),
    );
    const base = parsed.sourceFile.statements.at(-2);
    const card = parsed.sourceFile.statements.at(-1);
    assert(base !== undefined && isClassDeclaration(base));
    assert(card !== undefined && isClassDeclaration(card));
    const methods = new Map<string, Node | readonly Node[]>();
    memberEntries(base, methods, { statics: false, fields: true });

    expect(unknownMethod(methods, 'run')).toBe(true);

    memberEntries(card, methods, { statics: false, fields: true });

    expect(unknownMethod(methods, 'run')).toBe(false);
    expect(hasUnknownMethods(methods)).toBe(false);
  });
});
