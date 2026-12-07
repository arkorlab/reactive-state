import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { changedReferences } from '../src/compiler/cross-targets.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('callbacks supplied to helpers by an installed method', () => {
  it.each([
    ['function run(fn){fn();}', 'run(...[] as const,()=>this[key]());', true],
    ['function run(fn){fn();}', 'run(...[()=>this[key]()]);', true],
    ['function run(fn){fn();}', 'run(...[()=>this.fixed]);', false],
    ['function run(first,fn){fn();}', 'const xs=[] as const;run(...xs,1,()=>this[key]());', true],
    ['function run(first,fn){fn();}', 'run(...(flag?[]:[1]),()=>this[key]());', true],
    ['function run(first,fn){fn();}', 'run(1,()=>this.fixed,...[()=>this[key]()]);', false],
    ['function run(first,fn){fn();}', 'run(...external,()=>this[key]());', true],
    ['function run(){}', 'run(...external,()=>this[key]());', false],
    ['function run(fn){fn();}', 'run(()=>this.fixed,...external,()=>this[key]());', false],
    ['function run(...fns){fns[0]();}', 'run(...external,()=>this[key]());', true],
    ['function run(fn,o){fn(o);}', 'run(...[inspect,this]);', true],
    ['function run(fn,o){fn(o);}', 'run(make(),this);', true],
    ['function run(fn,o){fn(o);}', 'const selected=make();run(selected,this);', true],
    ['function run(fn,o){fn(o);}', 'run(flag?make():()=>0,this);', true],
    ['function run(fn,o){fn(o);}', 'run(...[make(),this]);', true],
    ['function run(fn,o){fn(o);}', 'run(quiet(),this);', false],
    ['function run(fn,o){void o.fixed;}', 'run(make(),this);', false],
    ['class Reader {constructor(fn,o){fn(o);}}', 'new Reader(...[make(),this]);', true],
    ['class Reader {constructor(fn,o){void o.fixed;}}', 'new Reader(...[make(),this]);', false],
  ] as const)('%s receiving %s', (helper, body, changed) => {
    using api = openTypeScript();
    using module = parseModule(
      api,
      'installed.ts',
      [
        'function inspect(o){o[key]();}function make(){return inspect;}function quiet(){return o=>o.fixed;}',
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
