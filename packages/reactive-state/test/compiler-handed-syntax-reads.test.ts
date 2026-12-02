import { isIdentifier, isVariableDeclaration, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { isExported, reads } from '../src/compiler/write-handed-syntax.ts';

function* nodes(root: Node): Iterable<Node> {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    yield node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
}

describe('reads and exports of an application binding', () => {
  it.each([
    ['const text = `field=${field}`;', true],
    ['field`board`;', false],
    ['draw`board=${field}`;', false],
  ] as const)('classifies the field in %s', (source, read) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'board.ts', source);
    const field = [...nodes(parsed.sourceFile)].find(
      (node) => isIdentifier(node) && node.text === 'field',
    );
    if (field === undefined) throw new Error(source);

    expect(reads(field.parent, field)).toBe(read);
  });

  it.each([
    ['const field = {}; export { field as item };', true],
    ['const field = {}; export { field } from "./other";', false],
    ['function outer() { const field = {}; } export { field } from "./other";', false],
    ['const field = {}; export type { field };', false],
  ] as const)('classifies the local declaration in %s', (source, exported) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'board.ts', source);
    const declaration = [...nodes(parsed.sourceFile)].find(isVariableDeclaration);
    if (declaration === undefined || !isIdentifier(declaration.name)) throw new Error(source);

    expect(isExported(declaration, declaration.name)).toBe(exported);
  });
});
