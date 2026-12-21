import { type Identifier, isIdentifier, isVariableDeclaration, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { declarationOf } from '../src/compiler/block-declarations.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const CONSTANTS = 8000;
/** What either may take, in milliseconds: read anew each time, each took more than four times it. */
const BUDGET = 3000;
const SECONDS_PER_RUN = 180_000;

/** Every node under `root` that `wanted` takes, in the order they are written. */
function nodesOf<T extends Node>(root: Node, wanted: (node: Node) => node is T): readonly T[] {
  const found: T[] = [];
  const visit = (node: Node): void => {
    if (wanted(node)) found.push(node);
    node.forEachChild(visit);
  };
  visit(root);
  return found;
}

describe('what a call’s callee is asked, of a module of many declarations', () => {
  it(
    'finds what each name of a long block is declared of in time proportional to the block',
    () => {
      const names = Array.from({ length: CONSTANTS }, (_, at) => `c${String(at)}`);
      const source = [
        ...names.map((name, at) => `const ${name} = ${String(at)};`),
        `export const ALL = [${names.join(', ')}];`,
      ].join('\n');
      using api = openTypeScript();
      using parsed = parseModule(api, 'long-block.ts', source);
      const reads = nodesOf(
        parsed.sourceFile,
        (node): node is Identifier => isIdentifier(node) && !isVariableDeclaration(node.parent),
      );

      const started = performance.now();
      const declared = reads.map((read) => declarationOf(read));
      const elapsed = performance.now() - started;

      expect(reads).toHaveLength(CONSTANTS);
      expect(declared.every((each) => each !== undefined && isVariableDeclaration(each))).toBe(
        true,
      );
      expect(elapsed).toBeLessThan(BUDGET);
    },
    SECONDS_PER_RUN,
  );
});
