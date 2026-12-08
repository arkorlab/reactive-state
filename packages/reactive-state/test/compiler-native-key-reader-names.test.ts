import { isClassDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { closedName } from '../src/compiler/native-bindings.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native key readers in a module with a local class', () => {
  it.each([
    ["Reflect.get.call(Reflect, row, 'constructor')", false],
    ["Reflect.get.apply(Reflect, [row, 'constructor'])", false],
    ["Reflect.apply(Reflect.get, Reflect, [row, 'constructor'])", false],
    ["Reflect.get.call(Reflect, row, 'title')", true],
    ["Reflect.get(row, 'constructor')", false],
  ] as const)('classifies %s', (read, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'labels.ts', `class Label {} new Label(); ${read};`);
    const [label] = parsed.sourceFile.statements;
    assert(label !== undefined && isClassDeclaration(label) && label.name !== undefined);

    expect(closedName(label.name)).toBe(expected);
  });
});
