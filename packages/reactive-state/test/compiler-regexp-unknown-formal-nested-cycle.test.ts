import { isFunctionDeclaration, isReturnStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { regexpHeldSelections } from '../src/compiler/render-regexp-held-selections.ts';
import { regexpMemberSelection } from '../src/compiler/render-regexp-member-selection.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('unknown nested formal selection', () => {
  it('retains the remaining path when a selected holder points to itself', () => {
    const source = `function select(key: string) {
      const holder = { box: {} };
      holder.box.loop = holder;
      return holder.box[key].label;
    }`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const statement = fn.body?.statements.at(-1);
    assert(
      statement !== undefined && isReturnStatement(statement) && statement.expression !== undefined,
    );
    const { value, keys } = regexpMemberSelection(statement.expression);
    const selected = regexpHeldSelections(value, keys);

    expect(selected?.map((item) => [item.value.getText(), item.keys])).toStrictEqual([
      ['holder', ['label']],
    ]);
  });
});
