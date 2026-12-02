import { isIdentifier, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { callsDirectEval } from '../src/compiler/cross-eval.ts';
import { openTypeScript } from '../src/compiler/index.ts';
import { parseModule } from '../src/compiler/typescript.ts';

const cases = [
  ['eval("1");', true],
  ['var eval = () => 1; eval("1");', false],
  ['(function(eval) { eval("1"); })(() => 1);', false],
  ['globalThis.eval("1");', false],
] as const;

describe('request-loaded direct eval identity', () => {
  it.each(cases)('respects original CommonJS lexical scope: %s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'writer.cjs', source);
    const pending: Node[] = [parsed.sourceFile];
    let found = false;
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isIdentifier(node) && node.text === 'eval' && callsDirectEval(node, true)) found = true;
      node.forEachChild((child) => {
        pending.push(child);
      });
    }

    expect(found).toBe(expected);
  });
});
