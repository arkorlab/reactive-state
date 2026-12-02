import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { globalPathOf } from '../src/compiler/code-globals.ts';
import { frameMemberName } from '../src/compiler/framed-bindings.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import type { Callees } from '../src/compiler/write-handed-formals.ts';
import { isNativeMethod } from '../src/compiler/write-handed-native-instances.ts';

const callees: Callees = {
  classesAlone: () => false,
  classesOf: () => [],
  functionsOf: () => ({ functions: [], unread: true }),
  givenOn: (): ReturnType<Callees['givenOn']> => undefined,
  nativeOpen: () => false,
  nativePathOf: (value) => globalPathOf(value)?.join('.'),
  nativeShadowed: () => false,
  replacedOn: () => false,
};

describe('native stream method receivers', () => {
  it.each([
    {
      what: 'a start arrow property',
      source: 'new ReadableStream({ start: controller => controller.enqueue("sample") });',
      method: 'enqueue',
      native: true,
    },
    {
      what: 'a pull function property',
      source:
        'new ReadableStream({ pull: function (controller) { controller.enqueue("sample"); } });',
      method: 'enqueue',
      native: true,
    },
    {
      what: 'a spread before the selected start',
      source:
        'new ReadableStream({ ...options, start(controller) { controller.enqueue("sample"); } });',
      method: 'enqueue',
      native: true,
    },
    {
      what: 'a spread after the selected start',
      source:
        'new ReadableStream({ start(controller) { controller.enqueue("sample"); }, ...options });',
      method: 'enqueue',
      native: false,
    },
    {
      what: 'a reassigned controller parameter',
      source:
        'new ReadableStream({ start(controller) { controller = alternative; controller.enqueue("sample"); } });',
      method: 'enqueue',
      native: false,
    },
    {
      what: 'a reader acquired with a constant bracket key',
      source: 'new ReadableStream()["getReader"]().read();',
      method: 'read',
      native: true,
    },
  ])('classifies $what', ({ method, native, source }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'stream-instance.ts', source);
    const receiver = receiverOf(parsed.sourceFile, method);
    assert(receiver !== undefined);

    expect(isNativeMethod(receiver, method, callees)).toBe(native);
  });
});

function receiverOf(root: Node, name: string): Expression | undefined {
  const pending: Node[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isCallExpression(node)) {
      const callee = node.expression;
      if (
        (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
        frameMemberName(callee) === name
      )
        return callee.expression;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return undefined;
}
