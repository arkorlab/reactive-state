import { isIdentifier, isNewExpression, type NewExpression, type Node } from 'typescript/ast';
import { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { multipartMaking } from '../src/compiler/multipart.ts';

const MULTIPART_REASON =
  'makes a `Request` or `Response` of `FormData`, whose multipart boundary is random';

const URL_ARGUMENT = "'https://example.com/'";

/** A deleting setter drops the request body only while an earlier setter or evaluated argument has not removed it. */
const CASES = [
  {
    id: 'inline: setter removes later setter',
    body: `return new Request(${URL_ARGUMENT},Object.assign({method:'POST',set skip(v){delete this.drop},set drop(v){delete this.body}},{body:new FormData(),skip:true,drop:true}));`,
    expected: MULTIPART_REASON,
  },
  {
    id: 'named: setter removes later setter',
    body: `const options={method:'POST',set skip(v){delete this.drop},set drop(v){delete this.body}};return new Request(${URL_ARGUMENT},Object.assign(options,{body:new FormData(),skip:true,drop:true}));`,
    expected: MULTIPART_REASON,
  },
  {
    id: 'an earlier setter that runs code',
    body: `return new Request(${URL_ARGUMENT},Object.assign({method:'POST',set skip(v){log(v)},set drop(v){delete this.body}},{body:new FormData(),skip:true,drop:true}));`,
    expected: MULTIPART_REASON,
  },
  {
    id: 'argument evaluation deletes setter',
    body: `const options={method:'POST',set drop(v){delete this.body}};return new Request(${URL_ARGUMENT},Object.assign(options,{body:new FormData(),drop:(delete options.drop,true)}));`,
    expected: MULTIPART_REASON,
  },
  {
    id: 'argument evaluation via Reflect',
    body: `const options={method:'POST',set drop(v){delete this.body}};return new Request(${URL_ARGUMENT},Object.assign(options,{body:new FormData(),drop:(Reflect.deleteProperty(options,'drop'),true)}));`,
    expected: MULTIPART_REASON,
  },
  {
    id: 'a later source deletes the setter',
    body: `const options={method:'POST',set drop(v){delete this.body}};return new Request(${URL_ARGUMENT},Object.assign(options,{body:new FormData(),drop:true},{note:(delete options.drop,1)}));`,
    expected: MULTIPART_REASON,
  },
  {
    id: 'inline deleting setter drops body',
    body: `return new Request(${URL_ARGUMENT},Object.assign({method:'POST',set drop(v){delete this.body}},{body:new FormData(),drop:true}));`,
    expected: undefined,
  },
  {
    id: 'named deleting setter drops body',
    body: `const options={method:'POST',set drop(v){delete this.body}};return new Request(${URL_ARGUMENT},Object.assign(options,{body:new FormData(),drop:true}));`,
    expected: undefined,
  },
  {
    id: 'two deleting setters drop the body',
    body: `return new Request(${URL_ARGUMENT},Object.assign({method:'POST',set skip(v){delete this.body},set drop(v){delete this.body}},{body:new FormData(),skip:true,drop:true}));`,
    expected: undefined,
  },
  {
    id: 'a data field before the setter',
    body: `return new Request(${URL_ARGUMENT},Object.assign({method:'POST',set drop(v){delete this.body}},{body:new FormData(),label:'x',drop:true}));`,
    expected: undefined,
  },
] as const;

describe('a deleting setter that an earlier setter or argument evaluation can remove', () => {
  let api: API;

  beforeAll(() => {
    api = new API({ cwd: process.cwd() });
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /** Reads `multipartMaking` on the `new Request(...)` construction in `body`. */
  function multipartOf(body: string): string | undefined {
    using parsed = api.createSourceFile(
      'multipart-deleting-setter-order.ts',
      `export function build(): Request { ${body} }\n`,
    );
    let target: NewExpression | undefined;
    const pending: Node[] = [parsed.sourceFile];
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      if (isNewExpression(at) && isIdentifier(at.expression) && at.expression.text === 'Request')
        target = at;
      at.forEachChild((child) => {
        pending.push(child);
      });
    }
    if (target === undefined) throw new Error(`No Request construction found in ${body}.`);
    return multipartMaking(target, 'Request');
  }

  it.each(CASES)('$id', ({ body, expected }) => {
    expect(multipartOf(body)).toBe(expected);
  });
});
