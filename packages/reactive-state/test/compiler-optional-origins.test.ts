import { isIdentifier, isReturnStatement, isVariableDeclaration, type Node } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import {
  framedArrayCallbackError,
  framedAsyncFactoryCallbackError,
  framedEnvironmentArrayCallbackError,
} from '../src/compiler/framed-array-callback-errors.ts';
import { framedReadableStreamResult } from '../src/compiler/framed-readable-stream-results.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function queuedError(value: Node): boolean {
  return value.getText() === 'new Error("sample")';
}

function awaitedQueuedError(
  value: Node,
  _made: boolean,
  _keys?: readonly string[],
  awaited?: boolean,
): boolean {
  return awaited === true && queuedError(value);
}

describe('opt-in stream and factory callback origins', () => {
  it.each([
    { what: 'an unchanged saved chunk', replacement: '', queued: true },
    {
      what: 'a mutated saved chunk',
      replacement: 'saved.value.message = "changed";',
      queued: true,
    },
    {
      what: 'a replaced saved chunk',
      replacement: 'saved.value = { message: "replacement" };',
      queued: undefined,
    },
  ])(
    'keeps the queued value only while the saved result still holds it ($what)',
    ({ replacement, queued }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'queued.ts',
        `
      async function sample() {
        const stream = new ReadableStream({ start(controller) { controller.enqueue(new Error("sample")); } });
        const saved = await stream.getReader().read();
        ${replacement}
        return saved.value;
      }
    `,
      );
      const declaration = findNode(
        parsed.sourceFile,
        (node) =>
          isVariableDeclaration(node) && isIdentifier(node.name) && node.name.text === 'saved',
      );
      assert(isVariableDeclaration(declaration) && declaration.initializer !== undefined);
      const selected = { made: false, keys: ['value'] };
      const source = declaration.initializer;

      expect(framedReadableStreamResult(source, selected, queuedError, true)).toBe(queued);
      expect(framedReadableStreamResult(source, selected, queuedError)).toBeUndefined();
    },
  );

  it('retains named fromAsync callback inputs at the fulfillment boundary only in the opt-in modes', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'factory.ts',
      `
      function convert(item: Error) { return item; }
      Array.fromAsync([new Error("sample")], convert);
    `,
    );
    const returned = findNode(parsed.sourceFile, (node) => isReturnStatement(node));
    assert(
      isReturnStatement(returned) &&
        returned.expression !== undefined &&
        isIdentifier(returned.expression),
    );
    const name = returned.expression;
    const types = new Set(['Error']);

    expect(framedArrayCallbackError(name, false, types, awaitedQueuedError)).toBe(false);
    expect(framedAsyncFactoryCallbackError(name, false, types, awaitedQueuedError)).toBe(true);
    expect(framedEnvironmentArrayCallbackError(name, false, types, awaitedQueuedError)).toBe(true);
  });
});

function findNode(root: Node, matches: (node: Node) => boolean): Node {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (matches(node)) return node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  throw new Error('Expected a source node.');
}
