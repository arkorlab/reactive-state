import { type Identifier, isIdentifier, isVariableDeclaration, type Node } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { isExported, reads } from '../src/compiler/write-handed-syntax.ts';

function findNode<Match extends Node>(
  root: Node,
  matches: (node: Node) => node is Match,
): Match | undefined {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (matches(node)) return node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return undefined;
}

describe('reads and exports of an application binding', () => {
  it.each([
    [`const text = \`field=\${field}\`;`, true],
    ['field`board`;', false],
    [`draw\`board=\${field}\`;`, false],
  ] as const)('classifies the field in %s', (source, read) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'board.ts', source);
    const field = findNode(
      parsed.sourceFile,
      (node): node is Identifier => isIdentifier(node) && node.text === 'field',
    );
    assert(field !== undefined, source);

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
    const declaration = findNode(parsed.sourceFile, isVariableDeclaration);
    assert(declaration !== undefined && isIdentifier(declaration.name), source);

    expect(isExported(declaration, declaration.name)).toBe(exported);
  });
});
