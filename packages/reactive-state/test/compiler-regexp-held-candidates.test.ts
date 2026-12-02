import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { unwrapped } from '../src/compiler/bounded.ts';
import { regexpHeldSelections } from '../src/compiler/render-regexp-held-selections.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('regular expression holder candidates', () => {
  it('returns one unknown member selection for an opaque spread', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'holder.ts', '({ ...settings });');
    const statement = parsed.sourceFile.statements[0];
    assert(statement !== undefined && isExpressionStatement(statement));
    const selected = regexpHeldSelections(unwrapped(statement.expression), [undefined, 'label']);

    expect(
      selected?.map(({ value, keys }) => [value.getText(parsed.sourceFile), keys]),
    ).toStrictEqual([['settings', [undefined, 'label']]]);
  });
});
