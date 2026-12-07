import { isExpressionStatement, isVariableStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { holds, selectedValue, unreadReaches } from '../src/compiler/middleware-selections.ts';
import { parseModule } from '../src/compiler/typescript.ts';

/** Object rest copies the source's fields at the destructuring statement. */
describe('object rest capture', () => {
  it.each([
    { target: 'holder.entry', source: 'holder', before: true },
    { target: 'holder.entry', source: 'holder', before: false },
    { target: 'alias["entry"]', source: 'alias', before: true },
    { target: 'alias["entry"]', source: 'alias', before: false },
  ])(
    'captures $source around a write to $target (before=$before)',
    ({ target, source, before }) => {
      using api = openTypeScript();
      const alias = source === 'alias' ? 'const alias = holder;' : '';
      const write = `${target} = replacement;`;
      using parsed = parseModule(
        api,
        'object-rest-capture.ts',
        `
        const original = { label: 'before' };
        const replacement = { label: 'after' };
        const holder = { entry: original };
        ${alias}
        ${before ? write : ''}
        const { ...copy } = ${source};
        ${before ? '' : write}
        copy.entry;
        copy;
      `,
      );
      const statements = parsed.sourceFile.statements;
      const first = statements[0];
      const second = statements[1];
      const member = statements.at(-2);
      const shell = statements.at(-1);
      assert(first !== undefined && isVariableStatement(first));
      assert(second !== undefined && isVariableStatement(second));
      assert(member !== undefined && isExpressionStatement(member));
      assert(shell !== undefined && isExpressionStatement(shell));
      const original = first.declarationList.declarations[0]?.initializer;
      const replacement = second.declarationList.declarations[0]?.initializer;
      assert(original !== undefined && replacement !== undefined);

      expect(selectedValue(member.expression)?.getStart()).toBe(
        before ? undefined : original.getStart(),
      );
      expect(unreadReaches(member.expression, replacement)).toBe(before);
      expect(holds(shell.expression, replacement, true)).toBe(before);
    },
  );
});
