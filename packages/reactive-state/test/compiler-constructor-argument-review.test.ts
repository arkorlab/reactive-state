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
const BOX = 'class Box{constructor(_,second=[]){return second}}';

const CASES = [
  {
    id: 'arrow unary body: spread operand',
    body: `${BOX} class Outer{constructor(value){const item={valueOf(){value=input;return 1}};const lookup=async()=>+item;return new Box(...[lookup(),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'arrow template body: spread operand',
    body: `${BOX} class Outer{constructor(value){const item={toString(){value=input;return 'x'}};const lookup=async()=>\`\${item}\`;return new Box(...[lookup(),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'arrow unary body: constant is quiet',
    body: `${BOX} class Outer{constructor(value){const item=1;const lookup=async()=>+item;return new Box(...[lookup(),value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'arrow template body: constant is quiet',
    body: `${BOX} class Outer{constructor(value){const item='x';const lookup=async()=>\`\${item}\`;return new Box(...[lookup(),value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'decorator: member of defined class',
    body: `${BOX} class Outer{constructor(value){function change(){value=input} return new Box(...[class { @change method(){} }, value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'decorator: class defined in spread',
    body: `${BOX} class Outer{constructor(value){function change(){value=input} return new Box(...[@change class {}, value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'decorator: property of defined class',
    body: `${BOX} class Outer{constructor(value){function change(){value=input} return new Box(...[class { @change field = 1 }, value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'decorator: uncalled method is quiet',
    body: `${BOX} class Outer{constructor(value){function change(){value=input} return new Box(...[class { method(){change()} }, value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'nested spread: iterable before operand',
    body: `class Inner{constructor(_,value=[]){return value}} class Outer{constructor(value?:object){const items={*[Symbol.iterator](){value=input;yield 1}};return new Inner(...[[...items],value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'nested spread: literal array is quiet',
    body: `class Inner{constructor(_,value=[]){return value}} class Outer{constructor(value?:object){const items=[1,2];return new Inner(...[[...items],value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'nested spread: call argument iterable',
    body: `class Inner{constructor(_,value=[]){return value}} class Outer{constructor(value?:object){const items={*[Symbol.iterator](){value=input;yield 1}};function pick(...all){return all}return new Inner(...[pick(...items),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'loop: do while condition rewrites array',
    body: `class Box{constructor(first){return first}} class Outer{constructor(){const args:unknown[]=[[]];let again=true;do{if(!again)return new Box(...args)}while(again&&((again=false),(args[0]=input),true));return {} as Outer}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'loop: for update rewrites array',
    body: `class Box{constructor(first){return first}} class Outer{constructor(){const args:unknown[]=[[]];for(let i=0;i<2;i++,args[0]=input){if(i===1)return new Box(...args)}return {} as Outer}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'loop: unwritten array keeps its tuple',
    body: `class Box{constructor(first){return first}} class Outer{constructor(){const args:unknown[]=[[]];let again=true;do{if(!again)return new Box(...args)}while(again&&((again=false),true));return {} as Outer}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'loop: omitted value, call before site',
    body: `${INNER} function prepare(){return 1} class Outer{constructor(value?:object){for(let i=0;i<2;i++){prepare();if(i===1)return new Inner(value);value=input}return {} as Outer}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'loop: omitted value, rebound after site',
    body: `${INNER} class Outer{constructor(value?:object){for(let i=0;i<2;i++){if(i===1)return new Inner(value);value=input}return {} as Outer}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'loop: omitted value, while condition',
    body: `${INNER} class Outer{constructor(value?:object){let i=0;while(i++<2&&((value=input),true)){if(i===2)return new Inner(value)}return {} as Outer}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'loop: omitted value, never rebound',
    body: `${INNER} function prepare(){return 1} class Outer{constructor(value?:object){for(let i=0;i<2;i++){prepare();if(i===1)return new Inner(value)}return {} as Outer}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'loop: omitted value, rebound before site',
    body: `${INNER} class Outer{constructor(value?:object){for(let i=0;i<2;i++){value=[];if(i===1)return new Inner(value)}return {} as Outer}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'rest key: leading zero',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...{'01':x=(value=input)}:any[]){}}new Prep(1,2);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'rest key: negative index',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(_head:any,...{'-1':x=(value=input)}:any[]){}}new Prep(1,2);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'rest key: fractional index',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...{'1.0':x=(value=input)}:any[]){}}new Prep(1,2);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'rest key: canonical index',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...{'1':x=(value=input)}:any[]){}}new Prep(1,2);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'rest key: length',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...{length:x=(value=input)}:any[]){}}new Prep(1,2);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'packed default: omitted element getter',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[{ ready }={get ready(){value=input;return 1}}]:any[]){}}new Prep();return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'packed default: supplied element',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[{ ready }={get ready(){value=input;return 1}}]:any[]){}}new Prep({ready:1});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'nested default: missing member getter',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({item:{ ready }={get ready(){value=input;return 1}}}:any){}}new Prep({});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'nested default: supplied member',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({item:{ ready }={get ready(){value=input;return 1}}}:any){}}new Prep({item:{ready:1}});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'unresolved key: default may run',
    body: `${INNER} class Outer{constructor(value?:object){function key(){return 'ready'}class Prep{constructor({[key()]:saved=(value=input)}:any){}}new Prep({});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'unresolved key: nested default may run',
    body: `${INNER} class Outer{constructor(value?:object){function key(){return 'ready'}class Prep{constructor({item:{[key()]:saved=(value=input)}}:any){}}new Prep({item:{}});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'resolved key: supplied member skips',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({['ready']:saved=(value=input)}:any){}}new Prep({ready:1});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'unresolved key: quiet default',
    body: `${INNER} class Outer{constructor(value?:object){function key(){return 'ready'}class Prep{constructor({[key()]:saved=1}:any){}}new Prep({});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'empty pattern: default runs',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({item:{}=(value=input,{})}:any){}}new Prep({});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'empty pattern: array default runs',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor([[]=(value=input,[])]:any){}}new Prep([]);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'empty pattern: quiet default',
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({item:{}={}}:any){}}new Prep({});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'helper pattern: getter, spread operand',
    body: `${BOX} class Outer{constructor(value?:object){function prepare({ ready }){return 1}return new Box(...[prepare({get ready(){value=input;return 1}}),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'helper pattern: getter, empty helper',
    body: `${BOX} class Outer{constructor(value?:object){function prepare({ ready }){}return new Box(...[prepare({get ready(){value=input;return 1}}),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'helper pattern: data, spread operand',
    body: `${BOX} class Outer{constructor(value?:object){function change(){value=input}function prepare({ ready }){return 1}return new Box(...[prepare({ready:1}),value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'helper pattern: getter through a variable',
    body: `${BOX} class Outer{constructor(value?:object){function prepare({ ready }){return 1}const opts={get ready(){value=input;return 1}};return new Box(...[prepare(opts),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'helper pattern: shorthand constant',
    body: `${BOX} class Outer{constructor(value?:object){function prepare({ ready }){return 1}const ready=1;return new Box(...[prepare({ ready }),value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'helper pattern: shorthand parameter',
    body: `${BOX} class Outer{constructor(value?:object){function prepare({ ready }){return 1}return new Box(...[prepare({ ready: maybe }),value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'helper pattern: default getter, omitted',
    body: `${BOX} class Outer{constructor(value?:object){function prepare({ ready } = { get ready(){value=input;return 1} }){return 1}return new Box(...[prepare(),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'helper pattern: default skipped, supplied',
    body: `${BOX} class Outer{constructor(value?:object){function prepare({ ready } = { get ready(){value=input;return 1} }){return 1}return new Box(...[prepare({ ready: 1 }),value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'helper pattern: getter, statement form',
    body: `${INNER} class Outer{constructor(value?:object){function prepare({ ready }){return 1}prepare({get ready(){value=input;return 1}});return new Inner(value)}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'helper pattern: data, statement form',
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input}function prepare({ ready }){return 1}prepare({ready:1});return new Inner(value)}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'helper pattern: default getter, statement',
    body: `${INNER} class Outer{constructor(value?:object){function prepare({ ready } = { get ready(){value=input;return 1} }){return 1}prepare();return new Inner(value)}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'helper pattern: shorthand, statement',
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input}function prepare({ ready }){return 1}prepare({ ready: maybe });return new Inner(value)}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'helper pattern: plain parameter, statement',
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input}function prepare(options){return 1}prepare(maybe);return new Inner(value)}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'logical body: constant false and',
    body: `${BOX} class Outer{constructor(value){const enabled=false;const item={get then(){value=input;return undefined}};const lookup=async()=>enabled&&item;return new Box(...[lookup(),value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'logical body: constant true or',
    body: `${BOX} class Outer{constructor(value){const enabled=true;const item={get then(){value=input;return undefined}};const lookup=async()=>enabled||item;return new Box(...[lookup(),value])}}return Object.isFrozen(new Outer());`,
    expected: undefined,
  },
  {
    id: 'logical body: unknown and still reads',
    body: `${BOX} class Outer{constructor(value){const item={get then(){value=input;return undefined}};const lookup=async()=>maybe&&item;return new Box(...[lookup(),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'logical body: constant true and reads',
    body: `${BOX} class Outer{constructor(value){const enabled=true;const item={get then(){value=input;return undefined}};const lookup=async()=>enabled&&item;return new Box(...[lookup(),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
  {
    id: 'logical body: constant false or reads',
    body: `${BOX} class Outer{constructor(value){const enabled=false;const item={get then(){value=input;return undefined}};const lookup=async()=>enabled||item;return new Box(...[lookup(),value])}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
  },
] as const;

describe('constructor argument review', () => {
  let api: API;

  beforeAll(() => {
    api = new API({ cwd: process.cwd() });
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  function metadataOf(body: string): string | undefined {
    using parsed = api.createSourceFile(
      'constructor-argument-review.ts',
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
