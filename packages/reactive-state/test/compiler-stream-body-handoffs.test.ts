import { type ForOfStatement, isForOfStatement, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { consumedStream } from '../src/compiler/written-streams.ts';

function lastLoop(root: Node): ForOfStatement | undefined {
  const pending: Node[] = [root];
  let found: ForOfStatement | undefined;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isForOfStatement(node) && (found === undefined || node.pos > found.pos)) found = node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/** Whether the last `for await` the source holds consumes a stream: it did before an array body was no consumption. */
function consumes(source: string): boolean {
  using api = openTypeScript();
  using parsed = parseModule(api, 'body.ts', source);
  const loop = lastLoop(parsed.sourceFile);
  return loop !== undefined && consumedStream(loop) !== undefined;
}

const STREAM = 'new ReadableStream()';

describe('a literal array body that code may replace with a stream where the walk does not read it', () => {
  it.each([
    ['Reflect.set', `Reflect.set(bag,'body',${STREAM});`],
    ['Reflect.defineProperty', `Reflect.defineProperty(bag,'body',{value:${STREAM}});`],
    ['Object.defineProperties', `Object.defineProperties(bag,{body:{value:${STREAM}}});`],
    ['a helper handed the holder', `function swap(held:any){held.body=${STREAM}}swap(bag);`],
    [
      'a helper handed the holder by a spread',
      `function swap(held:any){held.body=${STREAM}}swap(...[bag]);`,
    ],
    [
      'a constructor handed the holder',
      `class Swap{constructor(held:any){held.body=${STREAM}}}new Swap(bag);`,
    ],
    ['a variable that copies the holder', `let other=bag;other.body=${STREAM};`],
    ['a holder returned', `const get=()=>bag;get().body=${STREAM};`],
    ['a holder stored in a list', `const all=[bag];all[0].body=${STREAM};`],
  ] as const)('is read as a consumption after %s', (_name, change) => {
    expect(
      consumes(
        `const bag={body:[]};${change}\nasync function read(){for await(const part of bag.body){}}`,
      ),
    ).toBe(true);
  });

  it.each([
    [
      'a helper handed the holder above the body',
      `function swap(held:any){held.first.body=${STREAM}}swap(bag.first);`,
    ],
    ['a helper handed the holder', `function swap(held:any){held.first.body=${STREAM}}swap(bag);`],
  ] as const)('is read as a consumption of a nested body after %s', (_name, change) => {
    expect(
      consumes(
        `const bag={first:{body:[]}};${change}\nasync function read(){for await(const part of bag.first.body){}}`,
      ),
    ).toBe(true);
  });

  it.each([
    ['no other use', ''],
    ['a read of the body', 'console.log(bag.body);'],
    ['the body handed to a helper', 'function show(rows:unknown){return rows}show(bag.body);'],
    [
      'a sibling member handed to a helper',
      'function show(rows:unknown){return rows}show(bag.other);',
    ],
    ['a native that reads', 'JSON.stringify(bag);Object.keys(bag);structuredClone(bag);'],
    ['a copy of the holder', 'const copy={...bag};'],
    ['a constant that names the holder', 'const same=bag;same.size=1;'],
    ['an assignment of the body', "bag.body=['fresh'];"],
    ['an assignment of the body through `Object.assign`', "Object.assign(bag,{body:['fresh']});"],
    ['a method called on the holder', 'const call=()=>bag.read();'],
    [
      'a borrowed method',
      'function run(this:unknown){}run.call(bag);run.apply(bag,[]);run.bind(bag)();',
    ],
  ] as const)('stays no consumption beside %s', (_name, other) => {
    expect(
      consumes(
        `const bag={body:[],other:{},size:0,read(){return 1}};${other}\nasync function read(){for await(const part of bag.body){}}`,
      ),
    ).toBe(false);
  });
});
