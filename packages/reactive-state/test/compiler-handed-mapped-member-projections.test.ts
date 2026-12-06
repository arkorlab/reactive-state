import { isFunctionDeclaration } from 'typescript/ast';
import { describe, expect, it, assert } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { handedCallees } from '../src/compiler/write-handed-callees.ts';
import { formalsWritten } from '../src/compiler/write-handed-uses.ts';

/** Whether `read`, a function of the source, may write the first actual a call hands it. */
function readWritten(source: string): boolean {
  using api = openTypeScript();
  using parsed = parseModule(api, 'app.ts', source);
  const file = parsed.sourceFile;
  const fn = file.statements.find((one) => isFunctionDeclaration(one) && one.name?.text === 'read');
  assert.ok(fn);
  const callees = handedCallees(
    {
      parse: () => file,
      targetOf: () => {
        /* This fixture contains one module without imports. */
      },
      commits: () => false,
    },
    [file.fileName],
  );
  return formalsWritten(fn, callees).positions.has(0);
}

describe('a mapper that answers a member of the element it is handed', () => {
  // The member is a part of the element: a write through what the mapper answers writes the element.
  it.each([
    ['Array.from(rows, (item) => item.foo)[0].x = 1;', true],
    ['const first = Array.from(rows, (item) => item.foo)[0]; first.x = 1;', true],
    ['for (const value of Array.from(rows, (item) => item.foo)) value.x = 1;', true],
    ['Array.from(rows, (item) => item.foo.bar)[0].x = 1;', true],
    ['const first = Array.from(rows, (item) => item.foo)[0]; return first.x;', false],
    ['Array.from(rows, (item) => item.foo)[0] = {};', false],
  ] as const)('reads the write of %s', (body, expected) => {
    expect(readWritten(`function read(rows) { ${body} } read([{ foo: { bar: {} } }]);`)).toBe(
      expected,
    );
  });
});
