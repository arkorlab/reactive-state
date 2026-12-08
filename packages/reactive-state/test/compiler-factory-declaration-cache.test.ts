import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { frameDeclarationOf } from '../src/compiler/framed-bindings.ts';
import { framedCallReturns } from '../src/compiler/framed-values.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('unchanged local factory declarations', () => {
  it.each(['', 'make=another;'])(
    'reuses the same proof across distinct calls with %s',
    (change) => {
      using api = openTypeScript();
      using module = parseModule(
        api,
        'site.ts',
        `function make(value){return value};${change}make('a');make('b');make('c');`,
      );
      const calls = module.sourceFile.statements
        .filter(isExpressionStatement)
        .map((statement) => statement.expression)
        .filter(isCallExpression);
      const [initial, ...later] = calls;
      assert(initial);
      const proof = (call: typeof initial) =>
        framedCallReturns(call, frameDeclarationOf)?.map((answer) => answer.getText());
      proof(initial);
      using visits = vi.spyOn(module.sourceFile, 'forEachChild');
      const answers = later.map((call) => proof(call));

      expect(answers).toStrictEqual(change === '' ? [["'b'"], ["'c'"]] : [undefined, undefined]);
      expect(visits).not.toHaveBeenCalled();
    },
  );
});
