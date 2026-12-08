import { isCallExpression, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { keptMethodWrite, keptWrite } from '../src/compiler/settled.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const INSTALL = 'function install(target){target.body=new ReadableStream()}';
const READER = 'const reader={body:[],METHOD}';

/**
 * An asynchronous loop over a retained object's `body` consumes a stream unless the body is the
 * array the object holds where the method is called. A method that hands `this` on may replace that
 * body first, in this call or an earlier one, so the array does not prove the loop quiet.
 */
describe('a retained method that hands its receiver on before it iterates the receiver body', () => {
  it.each([
    {
      name: 'helper before the loop',
      method: 'async consume(){install(this);for await(const part of this.body){}}',
      expected: true,
    },
    {
      name: 'helper after the loop',
      method: 'async consume(){for await(const part of this.body){}install(this)}',
      expected: true,
    },
    {
      name: 'constant alias handed on',
      method: 'async consume(){const self=this;install(self);for await(const part of this.body){}}',
      expected: true,
    },
    {
      name: 'arrow handing the receiver on',
      method:
        'async consume(){const prepare=()=>install(this);prepare();for await(const part of this.body){}}',
      expected: true,
    },
    {
      name: 'cast receiver handed on',
      method:
        'async consume(){install(this as typeof reader);for await(const part of this.body){}}',
      expected: true,
    },
    {
      name: 'nothing handed on',
      method: 'async consume(){for await(const part of this.body){}}',
      expected: false,
    },
    {
      name: 'members read and handed on',
      method:
        'async consume(){log(this.body.length);const rows=this.body;for await(const part of this.body){}}',
      expected: false,
    },
    {
      name: 'members taken apart by a pattern',
      method:
        'async consume(){const {body:rows}=this;let chunk;({body:chunk}=this);for await(const part of this.body){}}',
      expected: false,
    },
    {
      name: 'nested function with own this',
      method:
        'async consume(){const other=function(){return install(this)};void other;for await(const part of this.body){}}',
      expected: false,
    },
  ])('$name: $expected', ({ method, expected }) => {
    const answers: Record<string, boolean> = {};
    for (const read of ['reader.consume()', 'reader.consume.call(reader)']) {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'reader.ts',
        `${INSTALL};${READER.replaceAll('METHOD', () => method)};export function read(){${read}}`,
      );
      const pending: Node[] = [parsed.sourceFile];
      let found = false;
      for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
        if (isCallExpression(node) && node.getText() === read)
          found = (keptWrite(node) ?? keptMethodWrite(node)) !== undefined;
        node.forEachChild((child) => {
          pending.push(child);
        });
      }

      answers[read] = found;
    }

    expect(answers).toStrictEqual({
      'reader.consume()': expected,
      'reader.consume.call(reader)': expected,
    });
  });
});
