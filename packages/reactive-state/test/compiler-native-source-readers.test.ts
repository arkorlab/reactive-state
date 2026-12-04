import {
  type Node,
  type SourceFile,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { functionNodes } from '../src/compiler/cross-functions.ts';
import { importedNativePipeWrites, nativePipeWrites } from '../src/compiler/native-pipe-writes.ts';
import { generatorReaderReceivers } from '../src/compiler/native-reader-generator-receivers.ts';
import { sourceCallableHolder } from '../src/compiler/native-source-callable.ts';
import { regexpConstructionCallables } from '../src/compiler/render-regexp-construction-callables.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A fixture's selection is written as its last statement. */
function lastValue(file: Pick<SourceFile, 'statements'>) {
  const statement = file.statements.at(-1);
  assert(statement !== undefined && isExpressionStatement(statement));
  return statement.expression;
}

describe('native readable stream declarations', () => {
  it.each([
    { declaration: 'const/* stream */ source = new ReadableStream();', destinations: ['sink'] },
    {
      declaration: 'const/* pair */ { readable: source } = new TransformStream();',
      destinations: ['sink'],
    },
    { declaration: 'let source = new ReadableStream(); source = other;', destinations: [] },
  ])('reads a source from $declaration', ({ declaration, destinations }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'stream.ts', `${declaration} source.pipeTo(sink);`);

    expect(
      nativePipeWrites(lastValue(parsed.sourceFile)).map((value) => value.getText()),
    ).toStrictEqual(destinations);
  });
});

describe('pipeThrough writable destination alternatives', () => {
  it.each([
    {
      label: 'assigned uninitialized local',
      setup: 'let pair; pair = { writable: local };',
      call: 'source.pipeThrough(pair)',
      expected: ['local'],
    },
    {
      label: 'conditionally assigned uninitialized local',
      setup: 'let pair; if (flag) pair = { writable: local };',
      call: 'source.pipeThrough(pair)',
      expected: ['local'],
    },
    {
      label: 'uninitialized var assigned through a pattern',
      setup: 'var pair; [pair] = [{ writable: local }];',
      call: 'source.pipeThrough(pair)',
      expected: ['local'],
    },
    {
      label: 'alias of an assigned local',
      setup: 'let pair; pair = { writable: local }; const alias = pair;',
      call: 'source.pipeThrough(alias)',
      expected: ['local'],
    },
    {
      label: 'mixed assignments to an uninitialized local',
      setup: 'let pair; if (flag) pair = { writable: local }; else pair = external;',
      call: 'source.pipeThrough(pair)',
      expected: ['local', 'external'],
    },
    {
      label: 'local without a supplied destination',
      setup: 'let pair;',
      call: 'source.pipeThrough(pair)',
      expected: [],
    },
    {
      label: 'alias of an unsupplied local',
      setup: 'let pair; const alias = pair;',
      call: 'source.pipeThrough(alias)',
      expected: [],
    },
    {
      label: 'parameter with a var redeclaration',
      setup: 'var external; if(flag) external = { writable: local };',
      call: 'source.pipeThrough(external)',
      expected: ['external', 'local'],
    },
    {
      label: 'implicitly supplied loop variable',
      setup: 'for(var pair of external) {} if(flag) pair = { writable: local };',
      call: 'source.pipeThrough(pair)',
      expected: ['pair', 'local'],
    },
    {
      label: 'mixed pair',
      setup: 'const pair = flag ? { writable: local } : external;',
      call: 'source.pipeThrough(pair)',
      expected: ['local', 'external'],
    },
    {
      label: 'reversed alternatives',
      setup: 'const pair = flag ? external : { writable: local };',
      call: 'source.pipeThrough(pair)',
      expected: ['external', 'local'],
    },
    {
      label: 'immutable alias of a mixed pair',
      setup: 'const first = flag ? external : { writable: local }; const pair = first;',
      call: 'source.pipeThrough(pair)',
      expected: ['external', 'local'],
    },
    {
      label: 'nullish pair',
      setup: 'const pair = external ?? { writable: local };',
      call: 'source.pipeThrough(pair)',
      expected: ['external', 'local'],
    },
    {
      label: 'later whole reassignment',
      setup: 'let pair = { writable: local }; if (flag) pair = external;',
      call: 'source.pipeThrough(pair)',
      expected: ['local', 'external'],
    },
    {
      label: 'opaque holder with an observed member write',
      setup: 'if (flag) external.writable = local;',
      call: 'source.pipeThrough(external)',
      expected: ['external', 'local'],
    },
    {
      label: 'deep alternatives',
      setup: 'const pair = flag ? { writable: local } : ready ? other : external;',
      call: 'source.pipeThrough(pair)',
      expected: ['local', 'other', 'external'],
    },
    {
      label: 'opaque call result',
      setup: 'const pair = flag ? { writable: local } : unknown();',
      call: 'source.pipeThrough(pair)',
      expected: ['local', 'unknown()'],
    },
    {
      label: 'selected opaque member',
      setup: 'const pair = flag ? { writable: local } : external.pair;',
      call: 'source.pipeThrough(pair)',
      expected: ['local', 'external.pair'],
    },
    {
      label: 'borrowed invocation',
      setup: 'const pair = flag ? { writable: local } : external;',
      call: 'Reflect.apply(ReadableStream.prototype.pipeThrough, source, [pair])',
      expected: ['local', 'external'],
    },
    {
      label: 'bound invocation',
      setup:
        'const pair = flag ? { writable: local } : external; const pipe = ReadableStream.prototype.pipeThrough.bind(source, pair);',
      call: 'pipe()',
      expected: ['local', 'external'],
    },
    {
      label: 'two fully known pairs',
      setup:
        'const pair = flag ? { writable: local, readable: external } : { writable: second, readable: other };',
      call: 'source.pipeThrough(pair)',
      expected: ['local', 'second'],
    },
    {
      label: 'known pair plus absent writable',
      setup: 'const pair = flag ? { writable: local } : { readable: external };',
      call: 'source.pipeThrough(pair)',
      expected: ['local'],
    },
    {
      label: 'opaque spread after own writable',
      setup: 'const pair = { writable: local, ...external };',
      call: 'source.pipeThrough(pair)',
      expected: ['local', 'external'],
    },
    {
      label: 'own writable after opaque spread',
      setup: 'const pair = { ...external, writable: local };',
      call: 'source.pipeThrough(pair)',
      expected: ['local'],
    },
    {
      label: 'known comma result',
      setup: 'const pair = (external, { writable: local });',
      call: 'source.pipeThrough(pair)',
      expected: ['local'],
    },
  ])('keeps each possible target for $label', ({ setup, call, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'pipe-pairs.ts',
      `export function run(external, other, flag) { const source = new ReadableStream(); ${setup} ${call}; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn) && fn.body !== undefined);
    const targets = nativePipeWrites(lastValue(fn.body)).map((value) => value.getText());

    expect(new Set(targets)).toStrictEqual(new Set(expected));
  });
});

describe('externally supplied pipe pair declarations', () => {
  it.each([
    ['declare let pair: TransformStream; source.pipeThrough(pair);', ['pair']],
    ['for (const pair of pairs) { source.pipeThrough(pair); }', ['pair']],
    ['try { throw value; } catch (pair) { source.pipeThrough(pair); }', ['pair']],
    ['export function run(pair = fallback) { source.pipeThrough(pair); }', ['pair']],
    ['import { pair } from "./pair.ts"; source.pipeThrough(pair);', ['pair']],
    ['export function run({pair}) { source.pipeThrough(pair); }', ['pair']],
    ['export function run({destination: pair}) { source.pipeThrough(pair); }', ['pair']],
    ['export function run({nested: {pair}}) { source.pipeThrough(pair); }', ['pair']],
    ['export function run([pair]) { source.pipeThrough(pair); }', ['pair']],
    ['export function run(...[pair]) { source.pipeThrough(pair); }', ['pair']],
    [
      'export function run({pair = { writable: local }}) { source.pipeThrough(pair); }',
      ['pair', 'local'],
    ],
    [
      'export function run({pair} = {pair: {writable: local}}) { source.pipeThrough(pair); }',
      ['pair', 'local'],
    ],
    [
      'export function run({pair}, flag) { if(flag) pair = {writable: local}; source.pipeThrough(pair); }',
      ['pair', 'local'],
    ],
    ['export function run({foo, ...pair}) { source.pipeThrough(pair); }', ['pair']],
    ['export function run({writable, ...pair}) { source.pipeThrough(pair); }', []],
    ['export function run([first, ...pair]) { source.pipeThrough(pair); }', []],
    ['for (var {pair} of pairs) { source.pipeThrough(pair); }', ['pair']],
    ['try { throw value; } catch ({pair}) { source.pipeThrough(pair); }', ['pair']],
    ['const {pair} = {pair: {writable: local}}; source.pipeThrough(pair);', ['local']],
  ] as const)('retains the selected holders in %s', (body, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'supplied-pipe.ts',
      `const source = new ReadableStream(); ${body}`,
    );
    const targets: string[] = [];
    function visit(node: Node): void {
      if (isCallExpression(node)) {
        for (const target of nativePipeWrites(node)) targets.push(target.getText());
      }
      node.forEachChild(visit);
    }
    visit(parsed.sourceFile);

    expect(new Set(targets)).toStrictEqual(new Set(expected));
  });
});

describe('imported pipeThrough writable destination alternatives', () => {
  it.each([
    'const bound = forward.bind(source); bound(pair);',
    'Reflect.apply(forward, source, [pair]);',
  ])('retains the known writable and unread holder through %s', (call) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'imported-pipe-pairs.ts',
      `import { forward } from "./pipe.ts"; export function run(external, flag) {
        const pair = flag ? { writable: local, readable } : external;
        ${call}
      }`,
    );
    const fn = parsed.sourceFile.statements.at(-1);
    assert(fn !== undefined && isFunctionDeclaration(fn) && fn.body !== undefined);
    const targets = importedNativePipeWrites(lastValue(fn.body), (value) =>
      value.getText() === 'forward' ? 'ReadableStream.prototype.pipeThrough' : undefined,
    );

    expect(new Set(targets.map((value) => value.getText()))).toStrictEqual(
      new Set(['external', 'local']),
    );
  });
});

describe('a native pipe with a positional invocation wrapper', () => {
  it('expands a local tuple factory before selecting the writable member', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'pipe.ts',
      `function args() { return [{ writable }]; } Reflect.apply(ReadableStream.prototype.pipeThrough, stream, args());`,
    );

    expect(
      nativePipeWrites(lastValue(parsed.sourceFile)).map((value) => value.getText()),
    ).toStrictEqual(['writable']);
  });
});

describe('native pipe destinations across repeated bindings', () => {
  it.each([
    {
      what: 'the first destination captured before another bind',
      source: `const pipe = ReadableStream.prototype.pipeTo.bind(stream, sink);
        const again = pipe.bind(null);
        again();`,
      expected: ['sink'],
    },
    {
      what: 'a native alias and a destination first captured by a later bind',
      source: `const native = ReadableStream.prototype.pipeTo;
        const pipe = native.bind(stream);
        const alias = pipe;
        const again = alias.bind(ignoredReceiver, sink);
        again(ignoredValue);`,
      expected: ['sink'],
    },
    {
      what: 'the earliest capture when multiple binds and call pass other values',
      source: `const pipe = ReadableStream.prototype.pipeTo.bind(stream, sink);
        const again = pipe.bind(ignoredReceiver, ignoredFirst);
        const last = again.bind(ignoredReceiver, ignoredSecond);
        last.call(ignoredReceiver, ignoredThird);`,
      expected: ['sink'],
    },
    {
      what: 'the first supplied argument of an apply after empty captures',
      source: `const pipe = ReadableStream.prototype.pipeTo.bind(stream);
        const again = pipe.bind(ignoredReceiver);
        again.apply(ignoredReceiver, [sink, ignoredValue]);`,
      expected: ['sink'],
    },
    {
      what: 'an opaque applied list when neither bind fixes a destination',
      source: `const pipe = ReadableStream.prototype.pipeTo.bind(stream);
        const again = pipe.bind(ignoredReceiver);
        again.apply(ignoredReceiver, entries);`,
      expected: ['entries'],
    },
    {
      what: 'a fixed destination ahead of an opaque applied list',
      source: `const pipe = ReadableStream.prototype.pipeTo.bind(stream, sink);
        const again = pipe.bind(ignoredReceiver);
        again.apply(ignoredReceiver, entries);`,
      expected: ['sink'],
    },
    {
      what: 'a captured pair’s writable member through Reflect.apply',
      source: `const pipe = ReadableStream.prototype.pipeThrough.bind(stream, { writable: sink, readable });
        const again = pipe.bind(ignoredReceiver, { writable: ignoredValue });
        Reflect.apply(again, ignoredReceiver, [opaque]);`,
      expected: ['sink'],
    },
    {
      what: 'an unread earlier spread and the next definite destination',
      source: `const pipe = ReadableStream.prototype.pipeTo.bind(stream, ...entries);
        const again = pipe.bind(ignoredReceiver, sink);
        again(ignoredValue);`,
      expected: ['entries', 'sink'],
    },
    {
      what: 'a written destination after an unread spread before another bind',
      source: `const pipe = ReadableStream.prototype.pipeTo.bind(stream, ...entries, sink);
        const again = pipe.bind(ignoredReceiver, ignoredValue);
        again();`,
      expected: ['entries', 'sink'],
    },
    {
      what: 'a written destination after an unread spread before an opaque apply',
      source: `const pipe = ReadableStream.prototype.pipeTo.bind(stream, ...entries, sink);
        const again = pipe.bind(ignoredReceiver);
        again.apply(ignoredReceiver, ignoredList);`,
      expected: ['entries', 'sink'],
    },
    {
      what: 'a source-written method with the same name',
      source: `const local = { pipeTo(value) {} };
        const pipe = local.pipeTo.bind(stream, sink);
        const again = pipe.bind(ignoredReceiver);
        again();`,
      expected: [],
    },
  ])('reads $what', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'rebound-pipe.ts', source);

    expect(
      nativePipeWrites(lastValue(parsed.sourceFile)).map((value) => value.getText()),
    ).toStrictEqual(expected);
  });

  it('skips later arguments when a nested spread literal supplies a destination', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'rebound-pipe-literal.ts',
      `const pipe = ReadableStream.prototype.pipeTo.bind(...[stream, ...entries, sink]);
        const again = pipe.bind(ignoredReceiver, ignoredValue);
        again();`,
    );
    const writes = nativePipeWrites(lastValue(parsed.sourceFile)).map((value) => value.getText());

    expect(writes).toContain('sink');
    expect(writes).not.toContain('ignoredValue');
  });
});

describe('the first bound receiver of a source generator', () => {
  it.each([
    { body: 'yield first; yield second;', call: 'bind(...values())', expected: ['first'] },
    { body: 'yield first; yield second;', call: 'bind(...values(1))', expected: ['first'] },
    { body: 'const saved = first; yield saved;', call: 'bind(...values())', expected: ['saved'] },
    { body: 'yield; yield second;', call: 'bind(...values())', expected: [] },
    { body: 'yield* options; yield second;', call: 'bind(...values())', expected: [] },
    { body: 'yield (yield first);', call: 'bind(...values())', expected: [] },
    { body: 'if (condition) yield first; yield second;', call: 'bind(...values())', expected: [] },
    { body: 'yield arguments[0];', call: 'bind(...values(1))', expected: [] },
    { body: 'yield first;', call: 'bind(other, ...values())', expected: [] },
  ])('reads $call for $body', ({ body, call, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'generator.ts', `function* values() { ${body} } fn.${call};`);
    const invocation = lastValue(parsed.sourceFile);
    assert(isCallExpression(invocation));

    expect(generatorReaderReceivers(invocation).map((value) => value.getText())).toStrictEqual(
      expected,
    );
  });
});

describe('a source-written callable holder', () => {
  it.each([
    { source: 'const fn = () => 1; fn;', keys: [], callable: true },
    { source: 'const holder = { fn: () => 1 }; holder;', keys: ['fn'], callable: true },
    { source: 'const Fn = class {}; Fn;', keys: [], callable: true },
    { source: 'const holder = { fn() {} }; holder;', keys: ['fn'], callable: true },
    { source: 'const holder = { label: 1 }; holder;', keys: ['label'], callable: false },
  ])('classifies $source', ({ source, keys, callable }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'callable.ts', source);

    expect(sourceCallableHolder(lastValue(parsed.sourceFile), keys)).toBe(callable);
  });
});

describe('callables installed from native descriptor maps', () => {
  it.each([
    {
      before: 'descriptors.enabled = { value: true };',
      target: 'holder',
      name: 'run',
      found: true,
    },
    {
      before: 'const alias = descriptors; alias.enabled = { value: true };',
      target: 'holder',
      name: 'run',
      found: true,
    },
    { before: '', target: 'holder', name: 'run', found: true },
    { before: '', target: 'holder', name: 'separate', found: false },
    { before: '', target: 'elsewhere', name: 'run', found: false },
  ])('reads the installed $name on $target after $before', ({ before, target, name, found }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'descriptor-callable.ts',
      `const holder = {};
       const descriptors: PropertyDescriptorMap = { run: { value: () => install() } };
       ${before}
       Object.defineProperties(${target}, descriptors);
       holder.${name}();`,
    );
    const invocation = lastValue(parsed.sourceFile);
    assert(isCallExpression(invocation));

    const callbacks = functionNodes(invocation.expression).map((value) => value.getText());

    expect(callbacks).toStrictEqual(found ? ['() => install()'] : []);
  });
});

describe('source construction callables', () => {
  it.each([
    { source: 'function Make() {} Make;', complete: true, count: 1 },
    { source: 'declare function Make(): void; Make;', complete: true, count: 0 },
    {
      source: 'let Make = function () {}; [Make] = values; Make;',
      complete: false,
      count: undefined,
    },
  ])('retains only proved implementation sources for $source', ({ source, complete, count }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'construction.ts', source);
    const found = regexpConstructionCallables(lastValue(parsed.sourceFile));

    expect(found !== undefined).toBe(complete);
    expect(found?.length).toBe(count);
  });
});
