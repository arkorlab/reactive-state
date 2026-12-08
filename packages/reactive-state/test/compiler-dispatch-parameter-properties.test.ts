import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changedReferences } from '../src/compiler/cross-targets.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * A constructor's parameter property keeps what it is handed with no mention in the constructor's
 * body, so a callback given to it can run later and is followed as one the body assigns is.
 */
describe('callbacks supplied to a constructor that keeps them as parameter properties', () => {
  it.each([
    [
      'class Reader {fn; constructor(fn){this.fn=fn;} run(){this.fn();}}',
      'new Reader(()=>this[key]());',
      true,
    ],
    [
      'class Reader {constructor(private fn){} run(){this.fn();}}',
      'new Reader(()=>this[key]());',
      true,
    ],
    [
      'class Reader {constructor(public fn){} run(){this.fn();}}',
      'new Reader(()=>this[key]());',
      true,
    ],
    [
      'class Reader {constructor(protected fn){} run(){this.fn();}}',
      'new Reader(()=>this[key]());',
      true,
    ],
    [
      'class Reader {constructor(readonly fn){} run(){this.fn();}}',
      'new Reader(()=>this[key]());',
      true,
    ],
    [
      'class Reader {constructor(private readonly fn){} run(){this.fn();}}',
      'new Reader(()=>this[key]());',
      true,
    ],
    [
      'class Base {} class Reader extends Base {constructor(override fn){super();}}',
      'new Reader(()=>this[key]());',
      true,
    ],
    ['class Reader {constructor(first, private fn){}}', 'new Reader(1,()=>this[key]());', true],
    ['class Reader {constructor(private first, fn){}}', 'new Reader(1,()=>this[key]());', false],
    ['class Reader {constructor(private fn){}}', 'new Reader(()=>this.fixed);', false],
    ['class Reader {constructor(fn){}}', 'new Reader(()=>this[key]());', false],
  ] as const)('%s receiving %s', (helper, body, changed) => {
    using api = openTypeScript();
    using module = parseModule(
      api,
      'installed.ts',
      [
        helper,
        'const receiver=[];const define=Object.defineProperty.bind(Object);',
        `define(receiver,'edit',{value:function(){${body}}});`,
      ].join('\n'),
    );
    const last = module.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));
    const call = last.expression;
    const receiver = call.arguments[0];
    assert(receiver !== undefined);

    expect(changedReferences(call, receiver).includes(receiver)).toBe(changed);
  });
});
