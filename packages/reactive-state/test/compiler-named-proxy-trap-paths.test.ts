import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  type Node,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { lentOf } from '../src/compiler/borrowed-paths.ts';
import { namedTrapsOf } from '../src/compiler/proxy-handlers.ts';
import { returnedOf, withCallees } from '../src/compiler/returned-answers.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { ITSELF, type Path } from '../src/compiler/write-paths.ts';

describe('arguments handed to named proxy traps', () => {
  it.each([
    ['Proxy.revocable(target, {get: read})', 'read', 2, ['proxy']],
    ['Proxy.revocable(target, {set: write})', 'write', 3, ['proxy']],
    ['Reflect.apply(Proxy.revocable, Proxy, [target, {get: read}])', 'read', 2, ['proxy']],
    ['new Proxy(target, {get: read})', 'read', 2, []],
    ['new Proxy(target, {set: write})', 'write', 3, []],
  ] as const)('%s', (source, name, receiver, keys) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'traps.ts', source);
    const [site] = parsed.sourceFile.statements;
    assert(site !== undefined && isExpressionStatement(site));
    const [trap] = namedTrapsOf(site.expression);
    assert(trap !== undefined);

    expect(isIdentifier(trap.callee) && trap.callee.text).toBe(name);

    const [target, handed] = trap.handed;

    expect(target?.at).toBe(0);

    expect(target !== undefined && isIdentifier(target.value) && target.value.text).toBe('target');

    expect(handed?.at).toBe(receiver);

    expect(handed?.value).toBe(site.expression);

    expect(handed?.keys).toStrictEqual(keys);
  });
});

describe('borrowed argument lists', () => {
  it.each([
    ['Promise.resolve.call(Promise, value)', ['value']],
    ['Reflect.apply(Promise.resolve, Promise, [value])', ['value']],
    ['Promise.resolve.bind(Promise, first)(second)', ['first', 'second']],
    ['Promise.resolve.apply(Promise, args)', undefined],
  ] as const)('%s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'borrowed.ts', source);
    const [site] = parsed.sourceFile.statements;
    assert(site !== undefined && isExpressionStatement(site) && isCallExpression(site.expression));
    const lent = lentOf(site.expression);

    expect(lent?.path).toStrictEqual(['Promise', 'resolve']);

    expect(lent?.given?.map((item) => (isIdentifier(item) ? item.text : undefined))).toStrictEqual(
      expected,
    );
  });
});

describe('recursive return analysis', () => {
  it('follows a recursive return cycle to its concrete return', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'calls.ts',
      'function a(){ return b() } function b(){ if (flag) return a(); return value; } a();',
    );
    const statements = parsed.sourceFile.statements;
    const last = statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const call = last.expression;
    const names = statements.filter((each) => isFunctionDeclaration(each));
    const parts = (node: Node, path: Path): readonly string[] => {
      if (isCallExpression(node)) return returnedOf(node, path, parts);
      return isIdentifier(node) ? [node.text] : [];
    };
    const answers = withCallees(
      (callee) => names.filter((fn) => isIdentifier(callee) && fn.name?.text === callee.text),
      () => returnedOf(call, ITSELF, parts),
      { close: (values) => [...new Set(values)], widen: (values) => [...new Set(values)] },
    );

    expect(answers).toStrictEqual(['value']);
  });
});
