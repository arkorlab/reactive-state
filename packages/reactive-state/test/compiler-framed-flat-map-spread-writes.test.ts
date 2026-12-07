import type { Node } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
