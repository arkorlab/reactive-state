import { isCallExpression } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { environmentArgumentFrames } from '../src/compiler/environment-argument-frames.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn } from '../src/compiler/untracked-reads.ts';

const RETURN_COUNT = 2049;
const TIMEOUT = 30_000;

describe('imported process argument-frame budget', () => {
  it(
    'keeps a source-known imported process on overflow',
    () => {
      const returns = Array.from(
        { length: RETURN_COUNT },
        () => "if(flag)return [runtime,'env',{},runtime];",
      ).join('');
      const text = `import runtime from 'node:process';function tuple(flag){${returns}return [runtime,'env',{},runtime]}export function use(flag){Reflect.set(...tuple(flag));}`;
      using api = openTypeScript();
      using parsed = parseModule(api, 'capture.ts', text);
      let selected: Parameters<typeof environmentArgumentFrames>[0] | undefined;
      firstIn(
        [parsed.sourceFile],
        (node) => {
          if (
            !isCallExpression(node) ||
            node.expression.getText(parsed.sourceFile) !== 'Reflect.set'
          )
            return;
          selected = node.arguments;
          return 'found';
        },
        () => false,
      );

      expect(selected).toBeDefined();

      expect(Boolean(environmentArgumentFrames(selected ?? [], true))).toBe(false);
    },
    TIMEOUT,
  );
});
