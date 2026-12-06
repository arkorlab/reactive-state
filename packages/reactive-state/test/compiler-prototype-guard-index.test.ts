import { isIdentifier, isVariableStatement } from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { bindingWritten } from '../src/compiler/native-proto-guards.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('written names read by native property guards', () => {
  it('indexes checks for multiple bindings in one source-file traversal', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'names.ts',
      [
        'const first = "draft";',
        'let second = "ready"; second = "done";',
        'function labels() { let first = "queued"; first = "saved"; return first; }',
      ].join('\n'),
    );
    const traversed = vi.spyOn(parsed.sourceFile, 'forEachChild');
    const assignments = parsed.sourceFile.statements
      .filter((statement) => isVariableStatement(statement))
      .flatMap((statement) => statement.declarationList.declarations)
      .map((declaration) => {
        assert(isIdentifier(declaration.name));
        return bindingWritten(declaration.name, declaration);
      });

    expect(assignments).toStrictEqual([false, true]);
    expect(traversed).toHaveBeenCalledTimes(1);
  });
});
