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

describe('a then call whose second argument is known to be absent', () => {
  it.each([
    ['Promise.reject(error).then(ok, void 0).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(ok, (void 0)).catch((e) => e)', ['e']],
    ['const none = undefined;\nPromise.reject(error).then(ok, none).catch((e) => e)', ['e']],
    ['const none = void 0;\nPromise.reject(error).then(ok, none).catch((e) => e)', ['e']],
    [
      'const none = undefined;\nconst alias = none;\nPromise.reject(error).then(ok, alias).catch((e) => e)',
      ['e'],
    ],
    ['const none = null;\nPromise.reject(error).then(ok, none).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(...[ok, ,]).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(...[ok, , handler]).catch((e) => e)', ['e']],
    ['Promise.reject(error).then(...[ok, void 0, handler]).catch((e) => e)', ['e']],
    ['const none = undefined;\nPromise.reject(error).then(...[ok, none]).catch((e) => e)', ['e']],
  ] as const)('reads the catch handler answers of %s', (code, answers) => {
    expect(
      inspect(code, (call) => {
        if (!isCallExpression(call)) throw new Error('missing call');
        return regexpRejectionAnswers(call)?.map((answer) => answer.getText());
      }),
    ).toStrictEqual(answers);
  });

  it.each([
    ['Promise.reject(error).then(ok, handler).catch((e) => e)', []],
    ['const handler = (x) => x;\nPromise.reject(error).then(ok, handler).catch((e) => e)', []],
    ['let none;\nPromise.reject(error).then(ok, none).catch((e) => e)', []],
    ['Promise.reject(error).then(ok, void 0 || handler).catch((e) => e)', []],
    ['const undefined = (x) => x;\nPromise.reject(error).then(ok, undefined).catch((e) => e)', []],
    ['Promise.reject(error).then(...[, (x) => x]).catch((e) => e)', []],
    ['Promise.reject(error).then(...[ok, (x) => x, ,]).catch((e) => e)', []],
  ] as const)('keeps a handler the compile cannot show absent in %s', (code, answers) => {
    expect(
      inspect(code, (call) => {
        if (!isCallExpression(call)) throw new Error('missing call');
        return regexpRejectionAnswers(call)?.map((answer) => answer.getText());
      }),
    ).toStrictEqual(answers);
  });

  it.each([
    [
      'const C = await Promise.reject(1).then((v) => v, void 0).catch(() => /sample/.constructor);',
      true,
    ],
    [
      'const none = undefined;\nconst C = await Promise.reject(1).then((v) => v, none).catch(() => /sample/.constructor);',
      true,
    ],
    [
      'const C = await Promise.reject(1).then(...[(v) => v, ,]).catch(() => /sample/.constructor);',
      true,
    ],
    [
      "const C = await Promise.reject(1).then(...[(v) => v, , () => ({ $1: 'safe' })]).catch(() => /sample/.constructor);",
      true,
    ],
    [
      'const handler = () => 0;\nconst C = await Promise.reject(1).then((v) => v, handler).catch(() => /sample/.constructor);',
      false,
    ],
    [
      'const C = await Promise.reject(1).then(...[(v) => v, () => 0]).catch(() => /sample/.constructor);',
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
