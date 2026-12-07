import {
  type CallExpression,
  isCallExpression,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';
import { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { inputMetadata } from '../src/compiler/input-metadata.ts';

const FROZEN_REASON =
  "calls `Object.isFrozen()` on what may be an input, whose flags differ between the browser's mutable value and the authority's frozen copy";

const INNER = 'class Inner { constructor(value: unknown = []) { return value as Inner; } }';

/** A loop that forwards the omitted `value` and, later in its body, rebinds it. */
function looped(loop: string): string {
  return `${INNER} class Outer{constructor(value?:object){${loop}return {} as Outer}}return Object.isFrozen(new Outer());`;
}

const CASES = [
  {
    id: 'known limit: one pass: for…of over a one-element array',
    body: looped('for(const each of [1]){if(maybe)return new Inner(value);value=input}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'known limit: one pass: for…of over a one-element array in parentheses',
    body: looped('for(const each of ([1])){if(maybe)return new Inner(value);value=input}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'known limit: one pass: do while a constant false',
    body: looped('do{if(maybe)return new Inner(value);value=input}while(false)'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a for…of target that assigns the forwarded parameter',
    body: looped('for(value of [input]){return new Inner(value)}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a for…of destructuring target that assigns it',
    body: looped('for([value] of [[input]]){return new Inner(value)}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a for…of iterable that assigns it before the body',
    body: looped('for(const each of [value=input]){return new Inner(value)}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a for…of target that assigns it, in parentheses',
    body: looped('for(value of ([input])){if(maybe)return new Inner(value)}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a for…of target that assigns another name',
    body: looped('let other:unknown;for(other of [input]){return new Inner(value)}'),
    expected: undefined,
  },
  {
    id: 'header: a for…of iterable that assigns another name',
    body: looped('let other:unknown;for(const each of [other=input]){return new Inner(value)}'),
    expected: undefined,
  },
  {
    id: 'header: a default in a declared target that the element needs',
    body: looped('for(const {x=(value=input)} of [{}]){return new Inner(value)}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a default that calls a function that assigns',
    body: looped(
      'function prepare(){value=input;return 1}for(const {x=prepare()} of [{}]){return new Inner(value)}',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a computed key in a declared target that assigns',
    body: looped("for(const {[(value=input,'x')]:x} of [{x:1}]){return new Inner(value)}"),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a default in an assignment target that the element needs',
    body: looped('let x:unknown;for({x=(value=input)} of [{}]){return new Inner(value)}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a default the element skips is refused with the loop',
    body: looped('for({x=(value=input)} of [{x:1}]){return new Inner(value)}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'known limit: a destructuring target of a loop that rebinds after the forward',
    body: looped('for(const {x} of [{x:1}]){if(maybe)return new Inner(value);value=input}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a destructuring target that assigns the forwarded parameter',
    body: looped('for({x:value} of [{x:input}]){return new Inner(value)}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a mixed target assigns the parameter beside a default',
    body: looped('let other:unknown;for([value,other=0] of [[input]]){return new Inner(value)}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'header: a property target whose setter assigns the parameter',
    body: looped(
      'const holder={set slot(next:unknown){value=input}};for(holder.slot of [1]){return new Inner(value)}',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'more passes: for…of over two elements',
    body: looped('for(const each of [1,2]){if(each===2)return new Inner(value);value=input}'),
    expected: FROZEN_REASON,
  },
  {
    id: 'more passes: for…of over a spread array',
    body: looped(
      'const many=[1,2];for(const each of [...many]){if(each===2)return new Inner(value);value=input}',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'more passes: do while a constant true',
    body: looped(
      'let first=true;do{if(!first)return new Inner(value);first=false;value=input}while(true)',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'more passes: do while an unknown condition',
    body: looped(
      'let first=true;do{if(!first)return new Inner(value);first=false;value=input}while(!first)',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'more passes: a one-element loop inside a repeating loop',
    body: looped(
      'for(let i=0;i<2;i++){for(const each of [1]){if(i===1)return new Inner(value)}value=input}',
    ),
    expected: FROZEN_REASON,
  },
] as const;

describe('forwarding an omitted argument from inside a loop', () => {
  let api: API;

  beforeAll(() => {
    api = new API({ cwd: process.cwd() });
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  function metadataOf(body: string): string | undefined {
    using parsed = api.createSourceFile(
      'forward-single-pass-loops.ts',
      `declare const kept: { n: number } | undefined;\nexport function check(input: { n: number }, maybe?: number): boolean { ${body} }\n`,
    );
    let target: CallExpression | undefined;
    const pending: Node[] = [parsed.sourceFile];
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      if (
        isCallExpression(at) &&
        isPropertyAccessExpression(at.expression) &&
        isIdentifier(at.expression.expression) &&
        at.expression.expression.text === 'Object' &&
        at.expression.name.text === 'isFrozen'
      ) {
        target = at;
      }
      at.forEachChild((child) => {
        pending.push(child);
      });
    }
    if (target === undefined) throw new Error(`No Object.isFrozen call found in ${body}.`);
    return inputMetadata(target);
  }

  it.each(CASES)('$id', ({ body, expected }) => {
    expect(metadataOf(body)).toBe(expected);
  });
});
