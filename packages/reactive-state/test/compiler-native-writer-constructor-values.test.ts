import { type Expression, isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeWriterFactory } from '../src/compiler/native-writer-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** What a constructor sets after `super()` that never names the instance, written for a writable stream. */
const WRITABLE = [
  {
    name: 'a collection',
    constructor: 'constructor() { super(); this.pending = new Set<string>(); }',
  },
  {
    name: 'a map and an encoder',
    constructor:
      'constructor() { super(); this.waiters = new Map(); this.encoder = new TextEncoder(); }',
  },
  {
    name: 'a collection kept in a local first',
    constructor:
      'constructor() { super(); const pending = new Set<string>(); this.pending = pending; }',
  },
  {
    name: 'a call that is not given the instance',
    constructor: 'constructor() { super(); this.label = makeLabel(); }',
  },
] as const;

/** Whether `check` holds of the callee of the call that ends `source`. */
function lastCall(source: string, check: (callee: Expression) => boolean): boolean {
  using api = openTypeScript();
  using parsed = parseModule(api, 'writer.ts', source);
  const last = parsed.sourceFile.statements.at(-1);
  assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

  return check(last.expression.expression);
}

/** A constructor's value that never names the instance leaves the writer native, as a field's initializer does. */
describe('stream subclasses whose constructors set fields to values of their own', () => {
  it.each([
    ...WRITABLE.map(({ name, constructor }) => {
      return {
        name,
        source: `class Local extends WritableStream { ${constructor} } new Local().getWriter();`,
        native: true,
      };
    }),
    {
      name: 'a collection of a base class',
      source:
        'class Base extends WritableStream { constructor() { super(); this.pending = new Set<string>(); } } class Local extends Base {} new Local().getWriter();',
      native: true,
    },
    {
      name: 'a collection on the writable side of a transform',
      source:
        'class Local extends TransformStream { constructor() { super(); this.pending = new Set<string>(); } } new Local().writable.getWriter();',
      native: true,
    },
  ])('tracks the writer factory with $name', ({ source, native }) => {
    expect(lastCall(source, (callee) => nativeWriterFactory(callee, 'write'))).toBe(native);
  });

  // A constructor read as keeping the writer lets the members of the class narrow the answer: a
  // writer method of its own is then no native factory, which a constructor not read could not show.
  it.each([
    ...WRITABLE.map(({ name, constructor }) => {
      return {
        name,
        source: `class Local extends WritableStream { ${constructor} getWriter() { return {}; } } new Local().getWriter();`,
      };
    }),
    {
      name: 'a collection on the writable side of a transform',
      source:
        'class Local extends TransformStream { constructor() { super(); this.pending = new Set<string>(); } get writable() { return custom; } } new Local().writable.getWriter();',
    },
  ])('reads the writer method of the class beside $name', ({ source }) => {
    expect(lastCall(source, (callee) => nativeWriterFactory(callee, 'write'))).toBe(false);
  });
});
