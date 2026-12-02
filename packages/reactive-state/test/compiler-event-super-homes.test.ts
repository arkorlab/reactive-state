import { isExpression, type Node, SyntaxKind } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { eventSuperReceiver } from '../src/compiler/event-super-receivers.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** Each case has one native super read whose surrounding owner can be inspected directly. */
function superRead(root: Node): Node | undefined {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.kind === SyntaxKind.SuperKeyword) return node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return undefined;
}

describe('lexical Event super receivers', () => {
  it.each([
    { code: 'return super.timeStamp;', native: true },
    { code: 'return class extends (super.timeStamp, Object) {};', native: true },
    { code: 'return class { [super.timeStamp]() {} };', native: true },
    { code: 'return { [super.timeStamp]() {} };', native: true },
    {
      code: 'return class extends Event { get stamp() { return super.timeStamp; } };',
      native: true,
    },
    {
      code: 'return class extends Object { get stamp() { return super.timeStamp; } };',
      native: false,
    },
    { code: 'return { get stamp() { return super.timeStamp; } };', native: false },
    { code: 'return class extends Event { static { void super.timeStamp; } };', native: false },
  ])('classifies the Event super receiver for $code', ({ code, native }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'event.ts',
      `class RecordEvent extends Event { stamp() { ${code} } }`,
    );
    const read = superRead(parsed.sourceFile);
    assert(read !== undefined && isExpression(read));

    expect(eventSuperReceiver(read)).toBe(native);
  });
});
