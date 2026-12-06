import path from 'node:path';

import { type CallExpression, type SourceFile, isCallExpression, type Node } from 'typescript/ast';
import { describe, expect, it, assert } from 'vitest';

import type { WriteReading } from '../src/compiler/cross-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { handedCallees } from '../src/compiler/write-handed-callees.ts';
import { handedValues } from '../src/compiler/write-handed-values.ts';

/** The values the last call of `source` hands to code the compile may not read, as a module write reads them. */
function handed(source: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'app.ts', source);
  const file: SourceFile = parsed.sourceFile;
  const reading: WriteReading = {
    parse: () => file,
    targetOf: (specifier, from) =>
      specifier.startsWith('./') ? path.resolve(path.dirname(from), specifier) : undefined,
    commits: () => false,
    files: [file.fileName],
  };
  let call: CallExpression | undefined;
  const visit = (node: Node): void => {
    node.forEachChild(visit);
    if (isCallExpression(node)) call = node;
  };
  file.forEachChild(visit);
  assert.ok(call);
  return handedValues(call, handedCallees(reading, reading.files)).map(({ value }) =>
    value.getText(),
  );
}

describe('a member a factory answers on one branch that a function or a class answers on another', () => {
  // A function or a class inherits from `Function.prototype`, which the application may have given a
  // `run` that writes what it is handed: the alternative that is not an object with its own `run`
  // must keep the state handed to the call in the values the compile follows.
  it.each([
    ['function () {}', true],
    ['() => 0', true],
    ['class {}', true],
    ['class { static other() {} }', true],
    ['{ run(s) {} }', false],
    ['{}', false],
  ] as const)('reads the other branch %s with Function.prototype open', (branch, expected) => {
    const values = handed(
      `Function.prototype.run = function (s) { s.n = 1; };
       function pick(flag) { if (flag) return { run(s) {} }; return ${branch}; }
       const state = {}; pick(flag).run(state);`,
    );

    expect(values.includes('state')).toBe(expected);
  });

  it('keeps the state out where Function.prototype holds no such method and no branch is a function', () => {
    const values = handed(
      `function pick(flag) { if (flag) return { run(s) {} }; return { run() {} }; }
       const state = {}; pick(flag).run(state);`,
    );

    expect(values).not.toContain('state');
  });
});
