import {
  isArrowFunction,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isVariableStatement,
  type Node,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { executorWalk } from '../src/compiler/event-executor-reach.ts';
import { selectedValue } from '../src/compiler/middleware-selections.ts';
import { callbackMutation } from '../src/compiler/middleware-serialization-writes.ts';
import { metEntries } from '../src/compiler/transfer-entries.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('executable regions of a promise executor', () => {
  it.each([
    {
      source: `class Task { static { resolve('eager'); } work() { resolve('unused'); } }`,
      calls: ["resolve('eager')"],
    },
    {
      source:
        'const Task = class extends base() { [key()]() {} static status = status(); field = field(); };',
      calls: ['base()', 'key()', 'status()'],
    },
    {
      source: "class Task { constructor(@decorate(resolve('constructor')) input = fallback()) {} }",
      calls: ["decorate(resolve('constructor'))", "resolve('constructor')"],
    },
    {
      source:
        "class Task { work(@decorate(resolve('method')) input = fallback()) { resolve('body'); } }",
      calls: ["decorate(resolve('method'))", "resolve('method')"],
    },
    { source: 'const holder = { callback: () => resolve(label) };', calls: [] },
    {
      source: "const holder = { [resolve('key')]() { resolve('body'); } };",
      calls: ["resolve('key')"],
    },
    {
      source: "const holder = { get [resolve('key')]() { resolve('body'); return 0; } };",
      calls: ["resolve('key')"],
    },
    {
      source: "const holder = { set [resolve('key')](value) { resolve(value); } };",
      calls: ["resolve('key')"],
    },
    { source: 'const callbacks = [() => resolve(label)];', calls: [] },
    {
      source: 'const callbacks = [() => resolve(label)]; callbacks[0]();',
      calls: ['callbacks[0]()', 'resolve(label)'],
    },
    {
      source: 'const holder = { callbacks: [() => resolve(label)] }; consume(holder);',
      calls: ['consume(holder)', 'resolve(label)'],
    },
  ])('finds the calls reached from $source', ({ source, calls }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'executor.ts', `function executor(resolve) { ${source} }`);
    const executor = parsed.sourceFile.statements[0];
    assert(
      executor !== undefined && isFunctionDeclaration(executor) && executor.body !== undefined,
    );

    expect(
      executorWalk(executor.body, () => [])
        .calls.map((call) => call.getText())
        .toSorted((left, right) => left.localeCompare(right)),
    ).toStrictEqual(calls);
  });
});

describe('a transfer list kept by a wrapper', () => {
  it.each([
    {
      source: 'const options = { transfer: list }; addTransfer(options, candidate);',
      retained: true,
    },
    { source: 'addTransfer({ transfer: list }, candidate);', retained: true },
    { source: 'const key = select(); addTransfer({ [key]: list }, candidate);', retained: true },
    {
      source:
        'const options = { transfer: list }; const { ...copy } = options; addTransfer(copy.transfer, candidate);',
      retained: true,
    },
    {
      source:
        'const options = { transfer: list }; const { [select()]: picked } = options; addTransfer(picked, candidate);',
      retained: true,
    },
    {
      source:
        'const options = { transfer: list, label }; const { transfer: items, ...copy } = options; addTransfer(copy, candidate);',
      retained: false,
    },
    {
      source:
        'const options = { transfer: list, metadata }; const { metadata: { [select()]: value } } = options; addTransfer(value, candidate);',
      retained: false,
    },
    {
      source:
        'const options = { transfer: list }; const { ["transfer"]: items } = options; addTransfer(items, candidate);',
      retained: true,
    },
    {
      source: 'function options() { return { transfer: list }; } later(candidate);',
      retained: true,
    },
    { source: 'structuredClone(candidate, { transfer: list });', retained: false },
    { source: 'postMessage(candidate, { transfer: list });', retained: false },
    {
      source: 'const options = { transfer: list }; structuredClone(candidate, options);',
      retained: false,
    },
    {
      source: 'const options = { transfer: list }; later(options.other, candidate);',
      retained: false,
    },
    {
      source:
        'const options = { transfer: list, add(item) { this.transfer.push(item); } }; options.add(candidate);',
      retained: true,
    },
    {
      source:
        'const options = { transfer: list, add() { this.transfer.push(candidate); } }; options.add();',
      retained: true,
    },
    {
      source:
        'const options = { transfer: list, metadata: { add(item) { this.label = item; } } }; options.metadata.add(candidate);',
      retained: false,
    },
  ])('accounts for values handed past the wrapper in $source', ({ source, retained }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'transfer.ts', `const list = []; ${source}`);
    const statement = parsed.sourceFile.statements[0];
    assert(statement !== undefined && isVariableStatement(statement));
    const binding = statement.declarationList.declarations[0];
    assert(binding !== undefined && isIdentifier(binding.name));

    expect(metEntries(binding.name).some((entry) => entry.getText() === 'candidate')).toBe(
      retained,
    );
  });
});

describe('a middleware literal receiver', () => {
  it.each([
    { literal: '{ __proto__: 1 }', key: '__proto__', value: undefined },
    { literal: '{ label: 2, __proto__: 1 }', key: 'label', value: '2' },
    { literal: '{ __proto__ }', key: '__proto__', value: '3' },
  ])('selects an own data property, when present, from $literal', ({ literal, key, value }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'middleware.ts',
      `const __proto__ = 3; const holder = ${literal}; holder.${key};`,
    );
    const read = parsed.sourceFile.statements.at(-1);
    assert(read !== undefined && isExpressionStatement(read));

    expect(selectedValue(read.expression)?.getText()).toBe(value);
  });

  it('retains callback writes into a collection destructured from a literal', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'middleware.ts',
      'const { labels } = { labels: [{ value: 1 }] }; labels.forEach((item) => { item.value = 2; });',
    );
    const read = parsed.sourceFile.statements.at(-1);
    assert(read !== undefined && isExpressionStatement(read) && isCallExpression(read.expression));
    const tracksWrite = callbackMutation(read.expression, {
      functionOf: (node) => (isArrowFunction(node) ? node : undefined),
      mutates: (name) => name.text === 'item',
      primitives: new Set(),
      retains: (value: Node) => isIdentifier(value) && value.text === 'labels',
    });

    expect(tracksWrite).toBe(true);
  });
});
