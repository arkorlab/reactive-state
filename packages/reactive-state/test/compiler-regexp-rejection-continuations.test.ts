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

describe('a rejection that continuations without a rejection handler pass on', () => {
  it.each([
    ['Promise.reject(error).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(ok).catch((e) => e)', ['e']],
    ['Promise.reject(error).finally(() => 0).then(ok).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(ok).then(ok).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(ok, (e) => e).catch((e) => e)', []],
    ['Promise.resolve(1).then(ok).catch((e) => e)', []],
    ['Promise.resolve(1).finally(() => 0).catch((e) => e)', []],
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
      'const C = await Promise.reject(1).then((value) => value).catch(() => /sample/.constructor);',
      true,
    ],
    ['const C = await Promise.reject(1).finally(() => 0).catch(() => /sample/.constructor);', true],
    ['const C = await Promise.reject(1).catch(() => /sample/.constructor);', true],
    [
      'const C = await Promise.resolve(1).then((value) => value).catch(() => /sample/.constructor);',
      false,
    ],
    [
      'const C = await Promise.reject(1).then((value) => value, () => 0).catch(() => /sample/.constructor);',
      false,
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
