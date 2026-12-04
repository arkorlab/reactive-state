import type { Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { framedRead } from '../src/compiler/framed.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
/** Native at retains reachable inserted errors while exact unrelated positions remain data. */
const CASES = [
  {
    group: 'at',
    id: 'read-only-row-in-loop',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];let result='';for(let i=0;i<2;i++){const row=rows[0]!;row[0] ??= error;result=row.at(0)!.stack;}return result;}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'read-only-aliased-row-in-loop',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];let result='';for(let i=0;i<2;i++){const row=rows[0]!;row[0] ??= error;result=row.at(0)!.stack;const alias=row;void alias['at'](0);}return result;}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'loop-reading-row-after-call',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];let result='';for(let i=0;i<2;i++){const row=rows[0]!;row[0] ??= error;result=row.at(0)!.stack;function clear(r){r[0]=undefined}clear(row);}return result;}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'loop-reading-row-with-override',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];let result='';for(let i=0;i<2;i++){const row=rows[0]!;row[0] ??= error;result=row.at(0)!.stack;row.at=function(){const value=this[0];this[0]=undefined;return value;};}return result;}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'saved-row-next-loop',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];let result='';for(let i=0;i<2;i++){const row=rows[0]!;row[0] ??= error;result=row.at(0)!.stack;row[0]=undefined;}return result;}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'saved-row-next-call',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];function read(){const row=rows[0]!;row[0] ||= error;const result=row.at(0)!.stack;row[0]=undefined;return result;}read();return read();}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'saved-row-allocated-inside-loop',
    source:
      "function frames(error:Error){let result='';for(let i=0;i<2;i++){const rows=[[{stack:'fixed'}]];const row=rows[0]!;row[0] ??= error;result=row.at(0)!.stack;row[0]=undefined;}return result;}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'saved-row-allocated-inside-call',
    source:
      "function frames(error:Error){function read(){const rows=[[{stack:'fixed'}]];const row=rows[0]!;row[0] ||= error;const value=row.at(0)!.stack;row[0]=undefined;return value;}read();return read();}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'saved-row-skipped-nullish',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];const row=rows[0]!;row[0] ??= error;return row.at(0)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'saved-row-applied-nullish',
    source:
      'function frames(error:Error){const rows=[[undefined]];const row=rows[0]!;row[0] ??= error;return row.at(0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'saved-row-skipped-or',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];const row=rows[0]!;row[0] ||= error;return row.at(0)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'saved-row-after-outer-edit',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];const row=rows[0]!;rows[0]![0]=undefined;row[0] ??= error;return row.at(0)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'saved-row-after-inner-edit',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}]];const row=rows[0]!;row[0]=undefined;row[0] ??= error;return row.at(0)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'saved-row-join-data',
    source:
      "function frames(error:Error){const rows=[['active','done']];const row=rows[0]!;return row.join(',');}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'saved-row-join-error',
    source:
      "function frames(error:Error){const rows=[[error]];const row=rows[0]!;return row.join(',');}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'row-saved-before-reverse',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}],[error]];const first=rows[0]!; rows.reverse();return first.at(0)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'row-saved-after-reverse',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}],[error]];rows.reverse(); const first=rows[0]!;return first.at(0)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'saved-row-inner-write',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}],[error]];const first=rows[0]!; first[0]=error;return first.at(0)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'saved-row-outer-replacement',
    source:
      "function frames(error:Error){const rows=[[{stack:'fixed'}],[error]];const first=rows[0]!; rows[0]=[error];return first.at(0)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'reversed-void-index',
    source:
      "function frames(error:Error){const values=[{ stack:'fixed' },error];values.reverse();return values.at(void 0 as unknown as number)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'unchanged-void-index',
    source:
      "function frames(error:Error){const values=[{ stack:'fixed' },error];return values.at(void 0 as unknown as number)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'reversed-explicit-index',
    source:
      "function frames(error:Error){const values=[{ stack:'fixed' },error];values.reverse();return values.at(0)!.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'reverse-after-void-read',
    source:
      "function frames(error:Error){const values=[{ stack:'fixed' },error];const selected=values.at(void 0 as unknown as number)!;values.reverse();return selected.stack;}",
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'at-push',
    source:
      'function frames(error:Error){const values:unknown[]=[];values.push(error);return values.at(0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'at-index-write',
    source:
      'function frames(error:Error){const values:unknown[]=[];values[0]=error;return values.at(0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'at-unshift',
    source:
      'function frames(error:Error){const values:unknown[]=[];values.unshift(error);return values.at(0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'at-borrowed',
    source:
      'function frames(error:Error){const values:unknown[]=[];values.push(error);return Array.prototype.at.call(values,0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'at-data-write',
    source:
      'function frames(error:Error){const values:unknown[]=[];values.push({stack:"data"});return values.at(0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'at-after-read',
    source:
      'function frames(error:Error){const values=[{stack:"fixed"}];const result=values.at(0)!.stack;values.push(error);return result;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'at-unrelated-index',
    source:
      'function frames(error:Error){const values:unknown[]=[{stack:"fixed"}];values[1]=error;return values.at(0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'at-own-data',
    source:
      'function frames(error:Error){const values:unknown[]=[];values.push(error);values.at=()=>({stack:"data"});return values.at(0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'at',
    id: 'at-false-branch',
    source:
      'function frames(error:Error){const values:unknown[]=[{stack:"fixed"}];if(false)values.push(error);return values.at(0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'at',
    id: 'at-local-made-words',
    source:
      'function frames(){const values:unknown[]=[];values.push(new Error("ours"));return values.at(0)!.message;}',
    invocation: 'frames()',
    refused: false,
  },
  {
    group: 'at',
    id: 'at-local-made-frames',
    source:
      'function frames(){const values:unknown[]=[];values.push(new Error("ours"));return values.at(0)!.stack;}',
    invocation: 'frames()',
    refused: true,
  },
  {
    group: 'at',
    id: 'at-shifted-index-write',
    source:
      'function frames(error:Error){const values:unknown[]=[{stack:"fixed"}];values[1]=error;values.shift();return values.at(0)!.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
] as const;

describe('source-written at readers', () => {
  it.each(CASES)('$id', ({ source, refused }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'source-writes.ts', source);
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

describe('source-written at shared modules', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$id', async ({ source, invocation, refused }) => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type {TodoFilter} from '@/navigation';",
        source,
        `export function normalizeFilter(value:string):TodoFilter{return String(${invocation}).length>40?'all':value==='active'||value==='done'?value:'all';}`,
      ].join('\n'),
    });
    apps.push(app);
    const reasons = compile(app).refusals.map((item) => item.reason);
    const shared = expect.stringContaining('a shared module that answers otherwise');
    const expected = refused ? [shared] : [];

    expect(reasons).toStrictEqual(expected);
  });
});
