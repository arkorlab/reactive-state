import { isExpressionWithTypeArguments, type Node, SyntaxKind } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { isTypeNode } from '../src/compiler/type-nodes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * The syntax the compiler's walks count among the types (`type-nodes.ts`): each expression with type
 * arguments — a class's heritage, an interface's, an instantiation expression — as TypeScript's own
 * `isTypeNode` counts it and 7.1's beta did, which its RC's leaves out; and a type node, as the RC's
 * counts it.
 */

/** Each node of `source` that is an expression with type arguments, by its text. */
function expressionsOf(source: string): string[] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'type-nodes.ts', source);
  const found: string[] = [];
  const visit = (node: Node): void => {
    if (isExpressionWithTypeArguments(node) && isTypeNode(node)) {
      found.push(source.slice(node.pos, node.end).trim());
    }
    node.forEachChild(visit);
  };
  visit(parsed.sourceFile);
  return found;
}

describe('the syntax the compiler counts among the types', () => {
  it.each([
    ['a class’s `extends`', 'class C extends Base<string> {}', ['Base<string>']],
    ['a class’s `implements` of no name', 'class C implements make(values) {}', ['make(values)']],
    [
      'an interface’s `extends` of no name',
      'interface J extends make(values) {}',
      ['make(values)'],
    ],
    ['an instantiation expression', 'const f = make<string>; void f;', ['make<string>']],
  ])('counts an expression with type arguments: %s', (_, source, texts) => {
    expect(expressionsOf(source)).toStrictEqual(texts);
  });

  it('counts a type node, and no value', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'type-nodes.ts', 'let value: string = name;');
    const kinds: SyntaxKind[] = [];
    const visit = (node: Node): void => {
      if (isTypeNode(node)) kinds.push(node.kind);
      node.forEachChild(visit);
    };
    visit(parsed.sourceFile);

    expect(kinds).toStrictEqual([SyntaxKind.StringKeyword]);
  });
});
