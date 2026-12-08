import { isFunctionDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { answersOf } from '../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { formalBehind } from '../src/compiler/write-handed-origins.ts';
import { CALLEES } from './support/source-origin-callees.ts';

/** Shallow and deep origins of the one return of an exported async function whose conditions are inputs. */
function continuationOrigins(body: string): readonly [boolean, boolean] {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'awaited-throw.ts',
    `export async function outer(original, flag) { ${body} }`,
  );
  const [fn] = parsed.sourceFile.statements;
  assert(fn !== undefined && isFunctionDeclaration(fn));
  const [answer] = answersOf(fn);
  assert(answer !== undefined);
  return [formalBehind(answer, false, CALLEES), formalBehind(answer, true, CALLEES)];
}

/** A handler that throws an awaited operand, and the catch handler that receives it. */
function thrown(setup: string, operand: string, handler: string): string {
  return `${setup} return await Promise.resolve(0).then(async () => { throw await ${operand}; }).catch(${handler});`;
}

describe('a handler that throws an awaited value', () => {
  it.each([
    [
      'a named object keeps the members written to it',
      thrown('const box = { slot: 0 }; box.slot = original;', 'box', 'reason => reason'),
      false,
      true,
    ],
    [
      'each named object of a conditional keeps its written members',
      thrown(
        'const a = { slot: 0 }; a.slot = original; const b = { slot: 1 };',
        '(flag ? a : b)',
        'reason => reason',
      ),
      false,
      true,
    ],
    [
      'an alias of a written object keeps the members written to it',
      thrown(
        'const box = { slot: 0 }; box.slot = original; const same = box;',
        'same',
        'reason => reason',
      ),
      false,
      true,
    ],
    [
      'a name written with a new value stays new',
      thrown('const box = { slot: 0 }; box.slot = {};', 'box', 'reason => reason'),
      false,
      false,
    ],
    [
      'a named object that was never written stays new',
      thrown('const box = { slot: 0 };', 'box', 'reason => reason'),
      false,
      false,
    ],
    ['an awaited input is the input', thrown('', 'original', 'reason => reason'), true, true],
    [
      'an undefined branch supplies the default of the catch parameter',
      thrown('', '(flag ? Promise.reject(1) : undefined)', '(reason = original) => reason'),
      true,
      true,
    ],
    [
      'a void branch supplies the default of the catch parameter',
      thrown('', '(flag ? Promise.reject(1) : void 0)', '(reason = original) => reason'),
      true,
      true,
    ],
    [
      'an undefined branch of a handler without a default stays new',
      thrown('', '(flag ? Promise.reject(1) : undefined)', 'reason => reason'),
      false,
      false,
    ],
    [
      'a null branch does not run the default of the catch parameter',
      thrown('', '(flag ? Promise.reject(1) : null)', '(reason = original) => reason'),
      false,
      false,
    ],
  ])('%s', (_name, body, shallow, deep) => {
    expect(continuationOrigins(body)).toStrictEqual([shallow, deep]);
  });
});
