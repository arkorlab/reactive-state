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

const BOX = 'class Box{constructor(_,second=[]){return second}}';

/** A helper called inside an expanded constructor spread, then the forwarded parameter `value`. */
function forwarded(helper: string, call: string): string {
  return `${BOX} class Outer{constructor(value?:object){${helper}return new Box(...[${call},value])}}return Object.isFrozen(new Outer());`;
}

const CASES = [
  {
    id: 'method member: a method is bound, not run',
    body: forwarded('function prepare({onReady}){return 1}', 'prepare({onReady(){}})'),
    expected: undefined,
  },
  {
    id: 'method member: an async method is bound, not run',
    body: forwarded('function prepare({onReady}){return 1}', 'prepare({async onReady(){}})'),
    expected: undefined,
  },
  {
    id: 'method member: a method is read, not run',
    body: forwarded('const o={onReady(){}};', 'o.onReady'),
    expected: undefined,
  },
  {
    id: 'method member: a method replaces an earlier getter',
    body: forwarded(
      'function prepare({onReady}){return 1}',
      'prepare({get onReady(){value=input;return 1},onReady(){}})',
    ),
    expected: undefined,
  },
  {
    id: 'method member: a getter replaces an earlier method',
    body: forwarded(
      'function prepare({onReady}){return 1}',
      'prepare({onReady(){},get onReady(){value=input;return 1}})',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'method member: a getter still runs',
    body: forwarded(
      'function prepare({onReady}){return 1}',
      'prepare({get onReady(){value=input;return 1}})',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'method member: a getter and setter pair still runs',
    body: forwarded(
      'function prepare({onReady}){return 1}',
      'prepare({get onReady(){value=input;return 1},set onReady(next){}})',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'method member: a getter read still runs',
    body: forwarded('const o={get onReady(){value=input;return 1}};', 'o.onReady'),
    expected: FROZEN_REASON,
  },
  {
    id: 'array pattern: a fresh array literal is bound, not read',
    body: forwarded('function prepare([entry]){return 1}', 'prepare([input])'),
    expected: undefined,
  },
  {
    id: 'array pattern: holes, several elements and a rest',
    body: forwarded(
      'function prepare([first,,third,...rest]){return 1}',
      'prepare([input,maybe,input,maybe])',
    ),
    expected: undefined,
  },
  {
    id: 'array pattern: an array held in a constant',
    body: forwarded(
      'const list=[input,maybe];function prepare([entry]){return 1}',
      'prepare(list)',
    ),
    expected: undefined,
  },
  {
    id: 'array pattern: an iterable runs its iterator',
    body: forwarded(
      'const items={*[Symbol.iterator](){value=input;yield 1}};function prepare([entry]){return 1}',
      'prepare(items)',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'array pattern: a spread in the literal runs its iterator',
    body: forwarded(
      'const items={*[Symbol.iterator](){value=input;yield 1}};function prepare([entry]){return 1}',
      'prepare([...items])',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'array pattern: a nested pattern reads its element',
    body: forwarded(
      'function prepare([{ready}]){return 1}',
      'prepare([{get ready(){value=input;return 1}}])',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'array pattern: a nested pattern of plain data',
    body: forwarded('function prepare([{ready}]){return 1}', 'prepare([{ready:1}])'),
    expected: undefined,
  },
  {
    id: 'array pattern: an element default still runs',
    body: forwarded('function prepare([entry=(value=input)]){return 1}', 'prepare([])'),
    expected: FROZEN_REASON,
  },
  {
    id: 'selected default: explicit undefined runs the default getter',
    body: forwarded(
      'function prepare({ready}={get ready(){value=input;return 1}}){return 1}',
      'prepare(undefined)',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'selected default: a constant undefined runs the default getter',
    body: forwarded(
      'const none=undefined;function prepare({ready}={get ready(){value=input;return 1}}){return 1}',
      'prepare(none)',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'selected default: void 0 runs the default getter',
    body: forwarded(
      'function prepare({ready}={get ready(){value=input;return 1}}){return 1}',
      'prepare(void 0)',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'selected default: explicit undefined runs the default iterator',
    body: forwarded(
      'const items={*[Symbol.iterator](){value=input;yield 1}};function prepare([entry]=items){return 1}',
      'prepare(undefined)',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'selected default: explicit undefined with a plain default',
    body: forwarded('function prepare({ready}={ready:1}){return 1}', 'prepare(undefined)'),
    expected: undefined,
  },
  {
    id: 'selected default: explicit undefined with a written array default',
    body: forwarded('function prepare([entry]=[input]){return 1}', 'prepare(undefined)'),
    expected: undefined,
  },
  {
    id: 'selected default: a supplied object skips the default getter',
    body: forwarded(
      'function prepare({ready}={get ready(){value=input;return 1}}){return 1}',
      'prepare({ready:1})',
    ),
    expected: undefined,
  },
  {
    id: 'selected default: an omitted argument runs the default getter',
    body: forwarded(
      'function prepare({ready}={get ready(){value=input;return 1}}){return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'body destructuring: a getter runs when the helper binds it',
    body: forwarded(
      'const item={get ready(){value=input;return 1}};function prepare(){const {ready}=item;return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'body destructuring: a rest copy runs a getter',
    body: forwarded(
      'const item={get ready(){value=input;return 1}};function prepare(){const {...copy}=item;return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'body destructuring: an iterable runs its iterator',
    body: forwarded(
      'const items={*[Symbol.iterator](){value=input;yield 1}};function prepare(){const [first]=items;return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'body destructuring: an inline helper binds a getter',
    body: forwarded(
      'const item={get ready(){value=input;return 1}};',
      '(()=>{const {ready}=item;return 1})()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'body destructuring: an assignment pattern runs a getter',
    body: forwarded(
      'const item={get ready(){value=input;return 1}};function prepare(){let ready;({ready}=item);return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'body destructuring: an assignment pattern runs an iterator',
    body: forwarded(
      'const items={*[Symbol.iterator](){value=input;yield 1}};function prepare(){let first;[first]=items;return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'body destructuring: plain data is bound, not run',
    body: forwarded(
      'const item={ready:1};function prepare(){const {ready}=item;return 1}',
      'prepare()',
    ),
    expected: undefined,
  },
  {
    id: 'body destructuring: a written array is bound, not run',
    body: forwarded('function prepare(){const [first,second]=[input,maybe];return 1}', 'prepare()'),
    expected: undefined,
  },
  {
    id: 'body destructuring: a written object with a method is bound, not run',
    body: forwarded('function prepare(){const {onReady}={onReady(){}};return 1}', 'prepare()'),
    expected: undefined,
  },
  {
    id: 'body destructuring: swapping two names is quiet',
    body: forwarded(
      'function prepare(){let first=1,second=2;[first,second]=[second,first];return 1}',
      'prepare()',
    ),
    expected: undefined,
  },
  {
    id: 'object assignment: a method of a written object is bound, not run',
    body: forwarded(
      'function prepare(){let onReady;({onReady}={onReady(){}});return 1}',
      'prepare()',
    ),
    expected: undefined,
  },
  {
    id: 'object assignment: a renamed target of plain data',
    body: forwarded(
      'function prepare(){let first;({ready:first}={ready:1});return 1}',
      'prepare()',
    ),
    expected: undefined,
  },
  {
    id: 'object assignment: a shorthand with a default that is plain data',
    body: forwarded(
      'function prepare(){let ready;({ready=2}={ready:input});return 1}',
      'prepare()',
    ),
    expected: undefined,
  },
  {
    id: 'object assignment: a getter of a written object still runs',
    body: forwarded(
      'function prepare(){let ready;({ready}={get ready(){value=input;return 1}});return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'object assignment: a getter beside a method still runs',
    body: forwarded(
      'function prepare(){let ready,onReady;({ready,onReady}={onReady(){},get ready(){value=input;return 1}});return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'object assignment: a rest copy still runs a getter',
    body: forwarded(
      'function prepare(){let copy;({...copy}={get ready(){value=input;return 1}});return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'object assignment: a value of unknown members still runs',
    body: forwarded(
      'const item={get ready(){value=input;return 1}};function prepare(){let ready;({ready}=item);return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'nested default: a body pattern reads the getter of the default it selects',
    body: forwarded(
      'function prepare(){const {ready:{x}={get x(){value=input;return 1}}}={};return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'nested default: a parameter pattern reads the getter of the default it selects',
    body: forwarded(
      'function prepare({ready:{x}={get x(){value=input;return 1}}}){return 1}',
      'prepare({})',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'nested default: an assignment pattern reads the getter of the default it selects',
    body: forwarded(
      'function prepare(){let x;({ready:{x}={get x(){value=input;return 1}}}={});return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'nested default: a second level of defaults is read',
    body: forwarded(
      'function prepare(){const {a:{b:{x}={get x(){value=input;return 1}}}={}}={};return 1}',
      'prepare()',
    ),
    expected: FROZEN_REASON,
  },
  {
    id: 'nested default: a default of plain data is bound, not run',
    body: forwarded('function prepare(){const {ready:{x}={x:1}}={};return 1}', 'prepare()'),
    expected: undefined,
  },
  {
    id: 'nested default: a default held in a constant of plain data',
    body: forwarded(
      'const defaults={x:1};function prepare(){const {ready:{x}=defaults}={};return 1}',
      'prepare()',
    ),
    expected: undefined,
  },
  {
    id: 'nested default: a parameter pattern whose default is plain data',
    body: forwarded('function prepare({ready:{x}={x:1}}){return 1}', 'prepare({})'),
    expected: undefined,
  },
  {
    id: 'nested default: no default beside a nested pattern of plain data',
    body: forwarded('function prepare(){const {ready:{x}}={ready:{x:1}};return 1}', 'prepare()'),
    expected: undefined,
  },
] as const;

describe('constructor argument patterns', () => {
  let api: API;

  beforeAll(() => {
    api = new API({ cwd: process.cwd() });
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  function metadataOf(body: string): string | undefined {
    using parsed = api.createSourceFile(
      'constructor-argument-patterns.ts',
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
