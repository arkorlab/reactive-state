import { isForOfStatement, type ForOfStatement, type Node } from 'typescript/ast';
import { describe, expect, it, vi } from 'vitest';

import * as factories from '../src/compiler/framed-values.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { consumedStream } from '../src/compiler/written-streams.ts';

function loops(root: Node): ForOfStatement[] {
  const pending: Node[] = [root];
  const found: ForOfStatement[] = [];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isForOfStatement(node)) found.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found.toSorted((left, right) => left.pos - right.pos);
}

describe('factory selections for an iterated body', () => {
  it.each([
    ['{body:[]}', false],
    ['unread', true],
  ] as const)('shares a repeated factory selection of %s', (returned, changes) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'iterable.ts',
      [
        `function make(){return ${returned}};const bag=make();`,
        'async function one(){for await(const part of bag.body){}}',
        'async function two(){for await(const part of bag.body){}}',
        'async function three(){for await(const part of bag.body){}}',
      ].join('\n'),
    );
    using checked = vi.spyOn(factories, 'framedCallReturns');
    const results = loops(parsed.sourceFile).map((loop) => consumedStream(loop) !== undefined);

    expect(results).toStrictEqual([changes, changes, changes]);
    expect(checked).toHaveBeenCalledTimes(1);
  });

  it('selects different body paths independently and observes a later property replacement', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'iterable.ts',
      [
        'function make(){return {first:{body:[]},second:{body:new ReadableStream()}}} const bag=make();',
        'async function read(){for await(const part of bag.first.body){}',
        'for await(const part of bag.second.body){}',
        'bag.first.body=new ReadableStream();for await(const part of bag.first.body){}}',
      ].join('\n'),
    );
    const results = loops(parsed.sourceFile).map((loop) => consumedStream(loop) !== undefined);

    expect(results).toStrictEqual([false, true, true]);
  });
});
