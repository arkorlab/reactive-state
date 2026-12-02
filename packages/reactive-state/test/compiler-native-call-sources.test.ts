import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isReturnStatement,
  isVariableStatement,
  type Expression,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { bodyMakerReading } from '../src/compiler/body-makers.ts';
import { ownCallerBefore } from '../src/compiler/cross-calls.ts';
import { eventGetterReceivers } from '../src/compiler/event-getter-receivers.ts';
import { importedFetchArguments } from '../src/compiler/imported-fetch-inputs.ts';
import { openTypeScript } from '../src/compiler/index.ts';
import { nativeCallableSource, nativeOutWrites } from '../src/compiler/native-out-writes.ts';
import { receiverSources } from '../src/compiler/receiver-sources.ts';
import { transferWrites } from '../src/compiler/transfer-writes.ts';
import { parseModule } from '../src/compiler/typescript.ts';

describe('written sources of native call arguments', () => {
  it('keeps the original receiver of a nested bound getter through ordinary invocation wrappers', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'events.ts',
      [
        "const getter = Object.getOwnPropertyDescriptor(Event.prototype, 'timeStamp')!.get!;",
        'const bound = getter.bind(original).bind(ignored);',
        'bound();',
        'bound.call(ignored);',
        'bound.apply(ignored, []);',
        'Reflect.apply(bound, ignored, []);',
        'bound.call();',
        'bound.apply();',
      ].join('\n'),
    );

    const invoked = parsed.sourceFile.statements.filter((each) => isExpressionStatement(each));
    expect(
      invoked.map((each) => eventGetterReceivers(each.expression).map((node) => node.getText())),
    ).toStrictEqual(Array.from({ length: invoked.length }, () => ['original']));
  });

  it('keeps a possible timestamp descriptor under an unread key', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'events.ts',
      [
        'const descriptors = Object.getOwnPropertyDescriptors(Event.prototype);',
        'descriptors[selected].get!.call(event);',
        'descriptors.type.get!.call(event);',
      ].join('\n'),
    );

    const invoked = parsed.sourceFile.statements.filter((each) => isExpressionStatement(each));
    expect(
      invoked.map((each) => eventGetterReceivers(each.expression).map((node) => node.getText())),
    ).toStrictEqual([['event'], []]);
  });

  it.each([
    ['selected', true],
    ['unrelated', false],
  ])('proves the own caller only for the lexical function named by %s', (target, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'callbacks.ts',
      [
        'function selected() {}',
        'selected.call = () => "ready";',
        `${target}.call(undefined);`,
      ].join('\n'),
    );

    const [fn, , called] = parsed.sourceFile.statements;
    if (
      fn === undefined ||
      !isFunctionDeclaration(fn) ||
      called === undefined ||
      !isExpressionStatement(called) ||
      !isCallExpression(called.expression)
    ) {
      throw new Error('Expected the function declaration and its call.');
    }
    expect(ownCallerBefore(fn, called.expression)).toBe(expected);
  });

  it('keeps a bound native destination from a written tuple', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'destinations.ts',
      'const fill = crypto.getRandomValues.bind(...[crypto, destination]); fill();',
    );
    const [call] = parsed.sourceFile.statements.slice(1);
    if (call === undefined || !isExpressionStatement(call) || !isCallExpression(call.expression))
      throw new Error('Expected the invocation of the bound function.');

    expect(nativeOutWrites(call.expression)?.map((node) => node.getText())).toStrictEqual([
      'destination',
    ]);
  });

  it.each([
    ['encoder.encodeInto.call(encoder, "ready", destination)', false],
    ['Reflect.apply(encoder.encodeInto, encoder, ["ready", destination])', false],
    ['encoder.encodeInto.bind(encoder)("ready", destination)', false],
    ['saved.call(encoder, "ready", destination)', true],
  ])('keeps the own-method proof at the native method read in %s', (invocation, captured) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'encoder.ts',
      [
        'function encode() {',
        '  const encoder = new TextEncoder();',
        ...(captured ? ['  const saved = encoder.encodeInto;'] : []),
        '  encoder.encodeInto = () => ({ read: 0, written: 0 });',
        `  return ${invocation};`,
        '}',
      ].join('\n'),
    );
    const [fn] = parsed.sourceFile.statements;
    const returned =
      fn !== undefined && isFunctionDeclaration(fn) ? fn.body?.statements.at(-1) : undefined;
    if (
      returned === undefined ||
      !isReturnStatement(returned) ||
      returned.expression === undefined ||
      !isCallExpression(returned.expression)
    ) {
      throw new Error('Expected the returned encoder call.');
    }
    const written = nativeOutWrites(returned.expression)?.map((node) => node.getText());
    expect(written).toStrictEqual(captured ? ['destination'] : []);
  });

  it('keeps bound clone options and the sources of written transfer selections', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'transfers.ts',
      [
        'const selected = chooseFirst ? [first] : [second];',
        'const clone = structuredClone.bind(...[undefined, value, { transfer: selected }]);',
        'clone();',
        'structuredClone(value, { transfer: [current ?? fallback, (choose, last), (target = entry)] });',
      ].join('\n'),
    );

    const calls = parsed.sourceFile.statements.flatMap((each) =>
      isExpressionStatement(each) && isCallExpression(each.expression) ? [each.expression] : [],
    );
    const targets = calls.map((call) =>
      transferWrites(call)
        ?.map((node) => node.getText())
        .toSorted(),
    );
    expect(targets).toStrictEqual([
      ['first', 'second'],
      ['current', 'entry', 'fallback', 'last'],
    ]);
  });

  it('keeps the last written own receiver after literal fields and spreads', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'receivers.ts',
      [
        'const direct = { promise: earlier, ...opaque, promise: latest };',
        'const spread = { promise: earlier, ...{ promise: latest } };',
        'const unknown = { promise: earlier, ...opaque };',
      ].join('\n'),
    );

    const received = parsed.sourceFile.statements
      .filter((each) => isVariableStatement(each))
      .map((each) => {
        const initializer = each.declarationList.declarations[0]?.initializer;
        if (initializer === undefined) throw new Error('Expected a written receiver.');
        return receiverSources(initializer, ['promise']).map((node) => node.getText());
      });
    expect(received).toStrictEqual([['latest'], ['latest'], ['earlier']]);
  });
});

/** A program resolver identifies the imported wrapper names written in these source files. */
function nativePath(expression: Expression): string | undefined {
  const { source, path } = nativeCallableSource(expression);
  if (path !== undefined) return path.join('.');
  if (!isIdentifier(source)) return undefined;
  return new Map([
    ['construct', 'Reflect.construct'],
    ['apply', 'Reflect.apply'],
    ['fetchFromHost', 'fetch'],
  ]).get(source.text);
}

describe('imported native call sources', () => {
  it.each([
    ['construct(Response, ["ready"]);'],
    ['apply(Response.json, Response, [{ ready: true }]);'],
  ])('recognizes a body producer through %s', (expression) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'body.ts',
      `import { construct, apply } from "./reflection"; ${expression}`,
    );

    expect(bodyMakerReading(nativePath)(parsed.sourceFile)).toBe(true);
  });

  it('retains an opaque argument list of a reflected imported fetch', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'requests.ts',
      'import { fetchFromHost } from "./requests"; Reflect.apply(fetchFromHost, undefined, args);',
    );
    const [, invoked] = parsed.sourceFile.statements;
    if (
      invoked === undefined ||
      !isExpressionStatement(invoked) ||
      !isCallExpression(invoked.expression)
    ) {
      throw new Error('Expected a reflected call.');
    }

    const inputs = importedFetchArguments(invoked.expression, nativePath);
    expect(inputs?.possible.map((each) => each.getText())).toContain('args');
  });
});
