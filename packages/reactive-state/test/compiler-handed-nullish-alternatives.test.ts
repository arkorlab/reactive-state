import path from 'node:path';

import { type SourceFile, isFunctionDeclaration } from 'typescript/ast';
import { describe, expect, it, assert } from 'vitest';

import type { WriteReading } from '../src/compiler/cross-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { handedCallees } from '../src/compiler/write-handed-callees.ts';
import { formalsWritten } from '../src/compiler/write-handed-uses.ts';

/** Whether `read`, a function of `app.ts`, may write the first actual a call hands it, read as a module write reads it. */
function readWritten(source: string): boolean {
  using api = openTypeScript();
  using resources = new DisposableStack();
  const files = new Map<string, SourceFile>([
    [path.resolve('app.ts'), resources.use(parseModule(api, 'app.ts', source)).sourceFile],
  ]);
  const reading: WriteReading = {
    parse: (name) => {
      const file = files.get(path.resolve(name));
      assert.ok(file, name);
      return file;
    },
    targetOf: (specifier, from) =>
      specifier.startsWith('./') ? path.resolve(path.dirname(from), specifier) : undefined,
    commits: () => false,
    files: [...files.keys()],
  };
  const fn = reading
    .parse('app.ts')
    .statements.find((one) => isFunctionDeclaration(one) && one.name?.text === 'read');
  assert.ok(fn);
  return formalsWritten(fn, handedCallees(reading, reading.files)).positions.has(0);
}

// `null` and `undefined` have no members to run: a member read off one throws, or an optional chain
// stops, so a condition that picks one beside an object with a method leaves that method the only
// callee.
describe('callees picked beside a null or an undefined', () => {
  it.each([
    ['function read(state){(flag ? { onChange(s) {} } : null)?.onChange(state);}', false],
    [
      'function read(state){const handlers = flag ? { onChange(s) {} } : null; handlers?.onChange(state);}',
      false,
    ],
    [
      'function read(state){const handlers = flag ? { onChange(s) {} } : undefined; handlers?.onChange(state);}',
      false,
    ],
    [
      'function read(state){const handlers = flag ? { onChange(s) {} } : void 0; handlers?.onChange(state);}',
      false,
    ],
    [
      'function read(state){const handlers = flag ? null : { onChange(s) {} }; handlers?.onChange(state);}',
      false,
    ],
    [
      'function read(state){const handlers = (flag && { onChange(s) {} }) || null; handlers?.onChange(state);}',
      false,
    ],
    // What the object does still decides, and so does any other alternative.
    ['function read(state){(flag ? { onChange(s) { s.n = 1; } } : null)?.onChange(state);}', true],
    [
      'function read(state){const handlers = flag ? { onChange(s) { s.n = 1; } } : undefined; handlers?.onChange(state);}',
      true,
    ],
    ['function read(state){(flag ? { onChange(s) {} } : 5)?.onChange(state);}', false],
  ] as const)('reads the callee in %s', (source, expected) => {
    expect(readWritten(source)).toBe(expected);
  });
});
