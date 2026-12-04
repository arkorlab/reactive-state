import { isCallExpression, isExpressionStatement, type Node } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { framedArrayFromHeld } from '../src/compiler/framed-array-from-results.ts';
import { framedRead } from '../src/compiler/framed.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Quiet finite native Array.from mappers retain original selected Error results. */
interface Case {
  readonly id: string;
  readonly source: string;
  readonly invocation: string;
  readonly refused: boolean;
  readonly reader?: boolean;
}

const CASES: readonly Case[] = [
  ...(
    [
      [
        'copied-json-record-direct',
        'return Array.from([...[JSON.parse(\'{"stack":"fixed"}\')]],x=>x)[0]!.stack;',
        false,
      ],
      [
        'copied-json-record-alias',
        'const record=JSON.parse(\'{"stack":"fixed"}\');const alias=record;return Array.from([...[alias]],x=>x)[0]!.stack;',
        false,
      ],
      [
        'copied-json-record-nested',
        'const record=JSON.parse(\'{"detail":{"stack":"fixed"}}\');return Array.from([...[record]],x=>x)[0]!.detail.stack;',
        false,
      ],
      [
        'copied-json-nearby-real-error',
        'const record=JSON.parse(\'{"stack":"fixed"}\');return Array.from([...[record,error]],x=>x)[1]!.stack;',
        true,
      ],
      [
        'copied-json-selected-reviver',
        "const record=JSON.parse('1',()=>({stack:'fixed'}));return Array.from([...[record]],x=>x)[0]!.stack;",
        false,
      ],
      [
        'copied-json-selected-shadow',
        "const JSON={parse(){return {stack:'fixed'};}};return Array.from([...[JSON.parse()]],x=>x)[0]!.stack;",
        false,
      ],
      [
        'copied-evaluation-later-native',
        "return Array.from([...[error],Object.assign(error,{stack:'fixed'})],x=>x)[0]!.stack;",
        false,
      ],
      [
        'copied-evaluation-earlier-native',
        "return Array.from([Object.assign(error,{stack:'fixed'}),...[error]],x=>x)[1]!.stack;",
        false,
      ],
      [
        'copied-evaluation-nested-effect',
        "return Array.from([...[error,...[Object.assign(error,{stack:'fixed'})]]],x=>x)[0]!.stack;",
        false,
      ],
      [
        'copied-evaluation-getter',
        "const row={get value(){Object.assign(error,{stack:'fixed'});return 0;}};return Array.from([...[error],row.value],x=>x)[0]!.stack;",
        false,
      ],
      [
        'copied-evaluation-quiet-tail',
        "return Array.from([...[error],{ok:true},'text'.trim()],x=>x)[0]!.stack;",
        true,
      ],
      [
        'copied-after-json-parse',
        'const fallback=JSON.parse("1");return Array.from([...[error]],x=>x)[0]!.stack??fallback;',
        true,
      ],
      [
        'copied-after-json-constant',
        'const json="1";const fallback=JSON.parse(json);return Array.from([...[error]],x=>x)[0]!.stack??fallback;',
        true,
      ],
      [
        'copied-after-json-fresh',
        'const fallback=JSON.parse("1");return Array.from([...[{stack:"known"}]],x=>x)[0]!.stack??fallback;',
        false,
      ],
      [
        'copied-after-json-reviver',
        'const fallback=JSON.parse("1",()=>{Object.assign(error,{stack:"fixed"});return 1;});return Array.from([...[error]],x=>x)[0]!.stack??fallback;',
        false,
      ],
      [
        'copied-after-json-shadow',
        'const JSON={parse(){Object.assign(error,{stack:"fixed"});return 1;}};const fallback=JSON.parse();return Array.from([...[error]],x=>x)[0]!.stack??fallback;',
        false,
      ],
      [
        'copied-shorthand-field',
        'const row={error};const item=row.error;return Array.from([...[item]],x=>x)[0]!.stack;',
        true,
      ],
      [
        'copied-explicit-field',
        'const row={error:error};const item=row.error;return Array.from([...[item]],x=>x)[0]!.stack;',
        true,
      ],
      [
        'copied-shorthand-fresh',
        'const field={stack:"fixed"};const row={field};const item=row.field;return Array.from([...[item]],x=>x)[0]!.stack;',
        false,
      ],
      [
        'copied-own-getter',
        'const row={get error(){return {stack:"fixed"};}};const item=row.error;return Array.from([...[item]],x=>x)[0]!.stack;',
        false,
      ],
      ['spread-character', 'return Array.from([..."abc"],x=>x)[1]!.toString();', false],
      ['spread-code-point-after', 'return Array.from([..."😀",error],x=>x)[1]!.stack;', true],
      ['spread-code-point-at', 'return Array.from([..."😀",error],x=>x)[0]!.toString();', false],
      ['mapped-trimmed', 'return Array.from([...[ " x ".trim() ]],x=>x)[0]!.toString();', false],
      [
        'mapped-captured-after-text',
        'return Array.from([...[ " x ".trim(),error ]],x=>x)[1]!.stack;',
        true,
      ],
      [
        'copied-row-update',
        'const row={detail:{stack:"fixed"}};const copy=Array.from([...[row,{detail:error}]],x=>x);row.detail=error;return copy[0]!.detail.stack;',
        true,
      ],
      [
        'copied-row-update-alias',
        'const row={detail:{stack:"fixed"}};const alias=row;const copy=Array.from([...[row]],x=>x);alias.detail=error;return copy[0]!.detail.stack;',
        true,
      ],
      [
        'copied-other-row-update',
        'const row={detail:{stack:"fixed"}};const other={detail:error};const copy=Array.from([...[row,other]],x=>x);other.detail=error;return copy[0]!.detail.stack;',
        false,
      ],
      [
        'explicit-error-message',
        'const fallback=" x ".trim();return Array.from([...[],new Error("fixed")],x=>x)[0]!.message??fallback;',
        false,
      ],
      [
        'explicit-error-stack',
        'const fallback=" x ".trim();return Array.from([...[],new Error("fixed")],x=>x)[0]!.stack??fallback;',
        true,
      ],
      [
        'named-closed-spread',
        'const records=[{stack:"one"},{stack:"two"}];const fallback=" x ".trim();return Array.from([...records],x=>x)[1]!.stack??fallback;',
        false,
      ],
      [
        'named-spread-captured',
        'const records=[{stack:"one"},error];const fallback=" x ".trim();return Array.from([...records],x=>x)[1]!.stack??fallback;',
        true,
      ],
      [
        'named-spread-replaced',
        'const records=[{stack:"one"},{stack:"two"}];records[1]=error;return Array.from([...records],x=>x)[1]!.stack;',
        true,
      ],
    ] as const
  ).map(([id, body, refused]) => {
    return {
      id,
      source: `function frames(error:Error){${body}}`,
      invocation: 'frames(new Error("ours"))',
      refused,
    };
  }),
  ...(
    [
      ['spread-record-fixed-message', '[...[{message:"fixed",error}]]', '0', 'message', false],
      ['spread-record-selected-error', '[...[{message:"fixed",error}]]', '0', 'error.stack', true],
      ['spread-fixed-position', '[...[{message:"fixed"},error]]', '0', 'message', false],
      ['spread-error-position', '[...[{message:"fixed"},error]]', '1', 'stack', true],
      [
        'nested-spread-fixed-position',
        '[...[...[{message:"fixed",extra:error}],error]]',
        '0',
        'message',
        false,
      ],
    ] as const
  ).map(([id, source, index, member, refused]) => {
    return {
      id,
      source: `function frames(error:Error){const prefix=" x ".trim();return Array.from(${source},item=>item)[${index}]!.${member}??prefix;}`,
      invocation: 'frames(new Error("ours"))',
      refused,
    };
  }),
  {
    id: 'preceding-trim-and-spread-original',
    source:
      'function frames(error:Error){const prefix=" x ".trim();return Array.from([...[error]],item=>item)[0]!.stack??prefix;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    id: 'preceding-trim-and-spread-fresh',
    source:
      'function frames(error:Error){const prefix=" x ".trim();return Array.from([...[{stack:"fixed"}]],item=>item)[0]!.stack??prefix;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    id: 'preceding-trim-and-fresh-mapper',
    source:
      'function frames(error:Error){const prefix=" x ".trim();return Array.from([...[error]],()=>({stack:"fixed"}))[0]!.stack??prefix;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    id: 'identity-review-frames',
    source: 'function frames(error:Error){return Array.from([error],value=>value)[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'identity-supplied-words',
    source: 'function frames(error:Error){return Array.from([error],value=>value)[0]!.message;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'function-identity',
    source:
      'function frames(error:Error){return Array.from([error],function(value){return value;})[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'const-mapper-identity',
    source:
      'function frames(error:Error){const select=(value:Error)=>value;return Array.from([error],select)[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'named-mapper-identity',
    source:
      'function frames(error:Error){function select(value:Error){return value;}return Array.from([error],select)[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'const-source-alias',
    source:
      'function frames(error:Error){const values=[error];return Array.from(values,value=>value)[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'const-native-alias',
    source:
      'function frames(error:Error){const copy=Array.from;return copy([error],value=>value)[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'computed-native-and-index',
    source:
      'function frames(error:Error){return globalThis.Array["from"]([error],value=>value)["0"]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'callback-parentheses',
    source:
      'function frames(error:Error){return Array.from([error],value=>(((value as Error))))[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'mapper-second-unused-index',
    source:
      'function frames(error:Error){return Array.from([error],(value,_index)=>value)[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'closed-captured-error',
    source: 'function frames(error:Error){return Array.from([0],()=>error)[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'closed-fresh-error',
    source:
      'function frames(error:Error){return Array.from([0],()=>new Error("fixed"))[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'fresh-error-own-words-pin',
    source:
      'function frames(error:Error){return Array.from([0],()=>new Error("fixed"))[0]!.message;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'literal-data-identity-pin',
    source:
      'function frames(error:Error){return Array.from([{stack:"fixed"}],value=>value)[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'literal-mapper-data-pin',
    source:
      'function frames(error:Error){return Array.from([error],()=>({stack:"fixed"}))[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'selected-later-data-pin',
    source:
      'function frames(error:Error){return Array.from([error,{stack:"fixed"}],value=>value)[1]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'mapper-index-data-pin',
    source:
      'function frames(error:Error){return String(Array.from([error],(_value,index)=>index)[0]);}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'hole-first-data-pin',
    source:
      'function frames(error:Error){return Array.from([,error],value=>value)[0]?.stack??"fixed";}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'empty-source-data-pin',
    source:
      'function frames(error:Error){return Array.from([]as Error[],()=>error)[0]?.stack??"fixed";}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'quiet-third-argument',
    source: 'function frames(error:Error){return Array.from([error],value=>value,0)[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'third-argument-repair-pin',
    source:
      'function frames(error:Error){return Array.from([error],value=>value,Object.assign(error,{stack:"fixed"}))[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'mapper-body-repair-pin',
    source:
      'function frames(error:Error){return Array.from([error],value=>{Object.assign(value,{stack:"fixed"});return value;})[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'mapper-default-repair-pin',
    source:
      'function frames(error:Error){return Array.from([undefined]as(Error|undefined)[],(value=Object.assign(error,{stack:"fixed"}))=>value)[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'source-custom-iterator-pin',
    source:
      'function frames(error:Error){const values=[error];values[Symbol.iterator]=function*():Generator<Error,undefined,unknown>{yield{stack:"fixed"}as Error;return undefined;};return Array.from(values,value=>value)[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'source-earlier-write-pin',
    source:
      'function frames(error:Error){const values=[error];values[0]={stack:"fixed"}as Error;return Array.from(values,value=>value)[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'source-accessor-repair-pin',
    source:
      'function frames(error:Error){return Array.from({length:1,get 0(){Object.assign(error,{stack:"fixed"});return error;}},value=>value)[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'prior-error-field-repair-pin',
    source:
      'function frames(error:Error){Object.assign(error,{stack:"fixed"});return Array.from([error],value=>value)[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'selector-effect-repair-pin',
    source:
      'function frames(error:Error){return Array.from([error],value=>value)[(Object.assign(error,{stack:"fixed"}),0)]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'saved-result-identity',
    source:
      'function frames(error:Error){const values=Array.from([error],value=>value);return values[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'saved-result-write-pin',
    source:
      'function frames(error:Error){const values=Array.from([error],value=>value);values[0]={stack:"fixed"}as Error;return values[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'local-array-shadow-pin',
    source:
      'function frames(error:Error){const Array={from(_values:Error[],_mapper:(value:Error)=>Error){return[{stack:"fixed"}];}};return Array.from([error],value=>value)[0]!.stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'spread-prepared-error',
    source:
      'function frames(error:Error){function collect(value:Error,prepare:()=>void){prepare();return Array.from([...[value]],item=>item)[0]!.stack;}return collect(error,()=>{Object.assign(error,{stack:"fixed"});});}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'spread-prepared-after-copy',
    source:
      'function frames(error:Error){function collect(value:Error,prepare:()=>void){const copy=Array.from([...[value]],item=>item);prepare();return copy[0]!.stack;}return collect(error,()=>{Object.assign(error,{stack:"fixed"});});}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'spread-quiet-before-copy',
    source:
      'function frames(error:Error){const n=3;return Array.from([...[error]],item=>item)[0]!.stack;}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'unknown-prefix-bridge-pin',
    source:
      'function frames(error:Error){function collect(value:Error,prepare:()=>void){prepare();return Array.from([value],item=>item)[0]!.stack;}return collect(error,()=>{Object.assign(error,{stack:"fixed"});});}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'quiet-prefix-control',
    source:
      'function frames(error:Error){function collect(value:Error,_prepare:()=>void){const unused=0;return Array.from([value],item=>item)[0]!.stack;}return collect(error,()=>{Object.assign(error,{stack:"fixed"});});}',
    refused: true,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'captured-owner-bridge-pin',
    source:
      'function frames(error:Error){function collect(value:Error,prepare:()=>void){prepare();function read(){return Array.from([value],item=>item)[0]!.stack;}return read();}return collect(error,()=>{Object.assign(error,{stack:"fixed"});});}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'owner-default-bridge-pin',
    source:
      'function frames(error:Error){function collect(value:Error,prepare:()=>void,unused=prepare()){return Array.from([value],item=>item)[0]!.stack;}return collect(error,()=>{Object.assign(error,{stack:"fixed"});});}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'ignored-tail-repair-pin',
    source:
      'function frames(error:Error){return(Array.from as(...args:unknown[])=>any)([error],(value:Error)=>value,undefined,Object.assign(error,{stack:"fixed"}))[0].stack;}',
    refused: false,
    invocation: 'frames(new Error("ours"))',
  },
  {
    id: 'zero-parameter-undefined-data',
    source:
      'function frames(error:Error){return Array.from([error],()=>undefined as unknown as {stack?:string}|undefined)[0]?.stack??"fixed";}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    id: 'zero-parameter-nan-data',
    source:
      'function frames(error:Error){return Array.from([error],()=>NaN as unknown as {stack?:string})[0]?.stack??"fixed";}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    id: 'zero-parameter-infinity-data',
    source:
      'function frames(error:Error){return Array.from([error],()=>Infinity as unknown as {stack?:string})[0]?.stack??"fixed";}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
];

describe('native Array.from mapper readers', () => {
  it.each(CASES)('$id', ({ source, refused, reader = refused }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'native-array-from-mappers.ts', source);
    const pending: Node[] = [parsed.sourceFile];
    let found = false;
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (framedRead(node) !== undefined) found = true;
      node.forEachChild((child) => {
        pending.push(child);
      });
    }

    expect(found).toBe(reader);
  });
});

describe('shared native Array.from mapper admissions', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$id', async ({ source, invocation, refused }) => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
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

describe('native Array.from mapper writer origins', () => {
  it('keeps the resolved mapper input after awaiting it (pin)', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'native-array-from-mappers.ts',
      `const item = { label: 'fixed' }; Array.from([item], (value) => Promise.resolve(value));`,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));
    assert(isCallExpression(last.expression), 'Expected an Array.from call.');
    const origins: { source: string; requiresAwait: boolean }[] = [];

    const found = framedArrayFromHeld(last.expression, 0, (value, _keys, requiresAwait) => {
      origins.push({ source: value.getText(parsed.sourceFile), requiresAwait });
    });

    expect(found).toBe(true);
    expect(origins).toStrictEqual([{ source: 'item', requiresAwait: true }]);
  });
});
