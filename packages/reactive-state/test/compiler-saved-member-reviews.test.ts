import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { framedCapturedValues } from '../src/compiler/framed-captured-selections.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function selectedLabels(source: string): string[] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'saved.ts', source);
  const read = parsed.sourceFile.statements.at(-1);
  assert(read && isExpressionStatement(read));

  const selected = framedCapturedValues(
    { value: read.expression, keys: ['label'] },
    read.expression,
  );
  return [
    ...new Set(
      selected.filter((each) => each.keys.length === 0).map((each) => each.value.getText()),
    ),
  ].toSorted((left, right) => left.localeCompare(right));
}

describe('ordinary values of saved object members', () => {
  it.each([
    ['separate before copying', '{nested:b}', '{nested:a}', ["'saved'"]],
    ['same before copying', '{nested:a}', '{nested:b}', ["'updated'"]],
    ['unchanged separate allocation', '{nested:b}', '{nested:b}', ["'saved'"]],
    ['same on either side', '{nested:a}', '{nested:a}', ["'updated'"]],
  ] as const)('reads the spread operand at the copy for %s', (_label, before, after, expected) => {
    const selected = selectedLabels(
      [
        "const a={label:'saved'}, b={label:'other'};",
        'let box={nested:a}; const alias=box;',
        `let source=${before}; box={...source}; source=${after};`,
        "const {nested}=alias; box.nested.label='updated'; alias.nested=b; nested;",
      ].join('\n'),
    );

    expect(selected).toStrictEqual(expected);
  });

  it.each([
    ['formerly shared', 'old.outer.inner=b', 'a', ["'new'"]],
    ['currently shared', 'old.outer.inner=b', 'b', ["'written'"]],
    ['still shared', 'old.outer.inner=a', 'a', ["'written'"]],
    ['possibly shared', 'if(flag)old.outer.inner=b', 'a', ["'new'", "'written'"]],
    ['not shared after two replacements', 'old.outer.inner=b; old.outer.inner=c', 'b', ["'third'"]],
  ] as const)(
    'compares the saved descendant at the member write for %s',
    (_label, update, shared, expected) => {
      const selected = selectedLabels(
        [
          "const a={label:'written'},b={label:'new'},c={label:'third'};",
          'let box={outer:{inner:a}};const old=box;const {outer}=old;',
          `${update};box={outer:{inner:${shared}}};`,
          "box.outer.inner.label='written';old.outer={inner:a};outer.inner;",
        ].join('\n'),
      );

      expect(selected).toStrictEqual(expected);
    },
  );

  it.each([
    ['original alias', "old.nested.label='updated';", ["'updated'"]],
    ['replacement binding', "box.nested.label='updated';", ["'saved'"]],
    ['conditional write', "if(flag)old.nested.label='updated';", ["'saved'", "'updated'"]],
    ['alias of replacement', "const next=box;next.nested.label='updated';", ["'saved'"]],
  ] as const)('recognizes the surviving reference for %s', (_label, write, expected) => {
    const selected = selectedLabels(
      [
        "let box={nested:{label:'saved'}}; const old=box;const {nested}=box;",
        "box={nested:{label:'other'}};",
        write,
        'nested;',
      ].join('\n'),
    );

    expect(selected).toStrictEqual(expected);
  });

  it.each([
    ['unconditional', "alias.inner={label:'intermediate'}; alias.inner.label='last';", ["'last'"]],
    [
      'conditional final write',
      "alias.inner={label:'intermediate'}; if(flag)alias.inner.label='last';",
      ["'intermediate'", "'last'"],
    ],
    [
      'another property',
      "alias.inner={label:'intermediate'}; alias.inner.other='last';",
      ["'intermediate'"],
    ],
    [
      'accessor in replacement',
      "alias.inner={get label(){return 'intermediate'},set label(value){}}; alias.inner.label='last';",
      ["'intermediate'", "'last'"],
    ],
  ] as const)(
    'reads the current descendant of a whole alias for %s',
    (_label, writes, expected) => {
      const selected = selectedLabels(
        [
          "let box={inner:{label:'first'}}; const alias=box;const saved={box};",
          writes,
          "box={inner:{label:'detached'}}; saved.box.inner;",
        ].join('\n'),
      );

      expect(selected).toStrictEqual(expected);
    },
  );
});
