import { isVariableDeclaration, type Node } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { returnedArrays } from '../src/compiler/framed-array-flatten.ts';
import { framedRead } from '../src/compiler/framed.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { application, type Application, compiledApp, removed } from './fixtures/application.ts';

/**
 * A flatMap callback that returns its third argument reads the array the receiver or a replacement
 * is. When a known write keeps an array a return spreads from being expanded exactly, the arrays
 * spread after it are still checked for the writes the compile does not follow.
 */
const CASES = [
  {
    id: 'known-append-then-later-spread-written-by-helper',
    source:
      'function frames(error:Error){const input=["a"]; input.push("b"); const other=["c"]; function add(items:unknown[]){items.push(error);} add(other); const copied=[...input,...other]; return String(copied.flatMap((_v,_i,arr)=>arr)[3]);}',
    refused: true,
  },
  {
    id: 'known-append-then-nested-spread-written-by-helper',
    source:
      'function frames(error:Error){const input=["a"]; input.push("b"); const tail=["c"]; function add(items:unknown[]){items.push(error);} add(tail); const middle=[...tail]; const copied=[...input,...middle]; return String(copied.flatMap((_v,_i,arr)=>arr)[3]);}',
    refused: true,
  },
  {
    id: 'known-append-then-later-spread-written-by-helper-text',
    source:
      'function frames(error:Error){const input=["a"]; input.push("b"); const other=["c"]; function add(items:unknown[]){items.push(error);} add(other); const copied=[...input,...other]; return String(copied.flatMap((_v,_i,arr)=>arr)[0]);}',
    refused: true,
  },
  {
    id: 'known-append-then-later-spread-left-alone',
    source:
      'function frames(error:Error){const input=["a"]; input.push("b"); const other=["c"]; const copied=[...input,...other]; return String(copied.flatMap((_v,_i,arr)=>arr)[2]);}',
    refused: false,
  },
  {
    id: 'known-append-then-later-spread-known-append',
    source:
      'function frames(error:Error){const input=["a"]; input.push("b"); const other=["c"]; other.push("d"); const copied=[...input,...other]; return String(copied.flatMap((_v,_i,arr)=>arr)[3]);}',
    refused: false,
  },
  {
    id: 'one-array-copied-before-and-after-a-helper-write',
    source:
      'function frames(error:Error){const items=["a"]; function add(list:unknown[]){list.push(error);} const before=[...items]; add(items); const after=[...items]; const copied=[...after,...before]; return String(copied.flatMap((_v,_i,arr)=>arr)[1]);}',
    refused: true,
  },
  {
    id: 'known-append-then-newer-and-older-copies-across-a-helper-write',
    source:
      'function frames(error:Error){const input=["x"]; input.push("y"); const tail=["a"]; function add(list:unknown[]){list.push(error);} const before=[...tail]; add(tail); const after=[...tail]; const copied=[...input,...after,...before]; return String(copied.flatMap((_v,_i,arr)=>arr)[3]);}',
    refused: true,
  },
  {
    id: 'older-copy-inside-a-spread-of-both-copies',
    source:
      'function frames(error:Error){const input=["x"]; input.push("y"); const tail=["a"]; function add(list:unknown[]){list.push(error);} const before=[...tail]; add(tail); const after=[...tail]; const both=[...after,...before]; const copied=[...input,...both]; return String(copied.flatMap((_v,_i,arr)=>arr)[3]);}',
    refused: true,
  },
  {
    id: 'one-array-copied-twice-before-a-helper-write',
    source:
      'function frames(error:Error){const items=["a"]; function add(list:unknown[]){list.push(error);} const before=[...items]; const after=[...items]; add(items); const copied=[...after,...before]; return String(copied.flatMap((_v,_i,arr)=>arr)[1]);}',
    refused: false,
  },
  {
    id: 'known-append-then-one-array-spread-twice-without-a-write',
    source:
      'function frames(error:Error){const input=["x"]; input.push("y"); const tail=["a"]; const before=[...tail]; const after=[...tail]; const copied=[...input,...after,...before]; return String(copied.flatMap((_v,_i,arr)=>arr)[3]);}',
    refused: false,
  },
  {
    id: 'known-append-then-ten-doubling-spreads',
    source:
      'function frames(error:Error){const input=["x"]; input.push("y"); const a0=["a"]; const a1=[...a0,...a0]; const a2=[...a1,...a1]; const a3=[...a2,...a2]; const a4=[...a3,...a3]; const a5=[...a4,...a4]; const a6=[...a5,...a5]; const a7=[...a6,...a6]; const a8=[...a7,...a7]; const a9=[...a8,...a8]; const a10=[...a9,...a9]; const copied=[...input,...a10]; return String(copied.flatMap((_v,_i,arr)=>arr)[0]);}',
    refused: false,
  },
] as const;

describe('native flatMap source with a known write before a later spread', () => {
  it.each(CASES)('$id', ({ source, refused }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'flat-map-spread-writes.ts', source);
    const pending: Node[] = [parsed.sourceFile];
    let found = false;
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (framedRead(node) !== undefined) found = true;
      node.forEachChild((child) => {
        pending.push(child);
      });
    }

    expect(found).toBe(refused);
  });
});

describe('the places a flatMap source spreads a written array', () => {
  it('names one place for each spread, and walks each array once', () => {
    const levels = Array.from(
      { length: 40 },
      (_value, at) => `const a${at + 1}=[...a${at},...a${at}];`,
    ).join(' ');
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'returned-arrays.ts',
      `const input=["x"]; const a0=["a"]; ${levels} const copied=[...input,...a40];`,
    );
    const pending: Node[] = [parsed.sourceFile];
    let found: readonly Node[] = [];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isVariableDeclaration(node) && node.name.getText() === 'copied' && node.initializer)
        found = returnedArrays(node.initializer);
      node.forEachChild((child) => {
        pending.push(child);
      });
    }

    // The return, `input`, `a40`, and the two spreads of each of the forty doubling arrays.
    expect(found).toHaveLength(1 + 2 + 2 * 40);
  });
});

describe('shared native flatMap source with a known write before a later spread', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(apps.map(async (app) => removed(app)));
  });

  it.each(CASES)('$id', async ({ source, refused }) => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type {TodoFilter} from '@/navigation';",
        source,
        "export function normalizeFilter(value:string):TodoFilter{return String(frames(new Error(\"ours\"))).length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);
    const reasons = compiledApp(app, api).refusals.map((item) => item.reason);
    const shared = expect.stringContaining('a shared module that answers otherwise');

    expect(reasons).toStrictEqual(refused ? [shared] : []);
  });
});
