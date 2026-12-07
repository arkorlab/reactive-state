import {
  type Expression,
  isCallExpression,
  isExpressionStatement,
  type SourceFile,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { unwrapped } from '../src/compiler/bounded.ts';
import { globalPathOf } from '../src/compiler/code-globals.ts';
import { regexpConstructorCapture } from '../src/compiler/render-regexp-capture.ts';
import { regexpRejectionAnswers } from '../src/compiler/render-regexp-rejection-answers.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn } from '../src/compiler/untracked-reads.ts';

function inspect<T>(code: string, read: (value: Expression, file: SourceFile) => T): T {
  using api = openTypeScript();
  using parsed = parseModule(api, 'review.ts', code);
  const last = parsed.sourceFile.statements.at(-1);
  if (last === undefined || !isExpressionStatement(last))
    throw new Error('missing final expression');
  return read(unwrapped(last.expression), parsed.sourceFile);
}

describe('the rejection handler a then call is given, written out or spread', () => {
  it.each([
    ['Promise.reject(error).then(ok, undefined).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(ok, null).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(ok, (undefined)).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(...[ok] as const).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(...[ok, undefined] as const).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(...args).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(ok, (x) => x).catch((e) => e)', []],
    ['Promise.reject(error).then(...[ok, (x) => x] as const).catch((e) => e)', []],
    ['Promise.reject(error).then(ok, ...[(x) => x] as const).catch((e) => e)', []],
    ['Promise.reject(error).then(ok, handler).catch((e) => e)', []],
  ] as const)('reads the catch handler answers of %s', (code, answers) => {
    expect(
      inspect(code, (call) => {
        if (!isCallExpression(call)) throw new Error('missing call');
        return regexpRejectionAnswers(call)?.map((answer) => answer.getText());
      }),
    ).toStrictEqual(answers);
  });

  it.each([
    [
      'const C = await Promise.reject(1).then((v) => v, undefined).catch(() => /sample/.constructor);',
      true,
    ],
    [
      'const C = await Promise.reject(1).then((v) => v, null).catch(() => /sample/.constructor);',
      true,
    ],
    [
      "const C = await Promise.reject(1).then(...[(v) => v, () => ({ $1: 'safe' })] as const).catch(() => /sample/.constructor);",
      false,
    ],
    [
      'const C = await Promise.reject(1).then((v) => v, () => 0).catch(() => /sample/.constructor);',
      false,
    ],
    [
      'const C = await Promise.reject(1).then(...[(v) => v] as const).catch(() => /sample/.constructor);',
      true,
    ],
  ] as const)('tracks the regular expression in %s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'capture.tsx',
      `export async function Widget(){${source}return <p>{C['$1']}</p>;}`,
    );

    expect(
      firstIn(
        [parsed.sourceFile],
        (node) => regexpConstructorCapture(node, globalPathOf),
        () => false,
      ) !== undefined,
    ).toBe(expected);
  });
});
