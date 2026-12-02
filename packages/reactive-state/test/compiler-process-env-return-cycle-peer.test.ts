import {
  type Expression,
  isIdentifier,
  isVariableDeclaration,
  type Node,
  type SourceFile,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { environmentProcessSource } from '../src/compiler/environment-process-source.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** Keep the original expression in the parsed tree. */
function resultOf(source: SourceFile): Expression {
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (
      isVariableDeclaration(node) &&
      isIdentifier(node.name) &&
      node.name.text === 'result' &&
      node.initializer !== undefined
    )
      return node.initializer;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  throw new Error('Missing result.');
}

describe('environment helper source cycles', () => {
  it('stops a cycle of original helper returns', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fixture.ts',
      'function one(){return two()} function two(){return one()} const result=one();',
    );

    expect(environmentProcessSource(resultOf(parsed.sourceFile), 'environment')).toBeUndefined();
  });
});
