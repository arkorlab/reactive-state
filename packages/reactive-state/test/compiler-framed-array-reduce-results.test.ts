import {
  isCallExpression,
  isFunctionDeclaration,
  isIdentifier,
  isPropertyAccessExpression,
  isReturnStatement,
  type Node,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { framedArrayReduction } from '../src/compiler/framed-array-reductions.ts';
import { framedRead } from '../src/compiler/framed.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Source-known native array results and writes preserve selected error identities. */
const CASES = [
  ...(
    [
      [
        'length-guard-first',
        'const rows=[{stack:"fixed"},error]; if(!rows.length)return "";return rows.reduce(acc=>acc).stack;',
        false,
      ],
      [
        'length-guard-last',
        'const rows=[error,{stack:"fixed"},,]; if(rows["length"]===0)return "";return rows.reduceRight(acc=>acc).stack;',
        false,
      ],
      [
        'length-alias-read',
        'const rows=[,{stack:"fixed"},error]; const alias=rows;const count=alias.length;return count&&rows.reduce(acc=>acc).stack;',
        false,
      ],
      [
        'length-write-before-reduce',
        'const rows=[{stack:"fixed"}];rows.length=0;rows[3]=error;return rows.reduce(acc=>acc).stack;',
        true,
      ],
      [
        'length-guard-captured',
        'const rows=[,error,{stack:"fixed"}];if(!rows.length)return "";return rows.reduce(acc=>acc).stack;',
        true,
      ],
    ] as const
  ).map(([id, body, refused]) => {
    return {
      group: 'reduce',
      id,
      source: `function frames(error:Error){${body}}`,
      invocation: 'frames(new Error("ours"))',
      refused,
    };
  }),
  {
    group: 'reduce',
    id: 'named-sparse-first-present',
    source:
      'function frames(error:Error){const rows=[,error,{stack:"fixed"}];return rows.reduce(acc=>acc)?.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'named-sparse-reverse-first-present',
    source:
      'function frames(error:Error){const rows=[{stack:"fixed"},error,,];return rows.reduceRight(acc=>acc)?.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'named-array-populated-past-zero',
    source:
      'function frames(error:Error){const rows=[];rows[3]=error;return rows.reduce(acc=>acc)?.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'aliased-sparse-endpoint',
    source:
      'function frames(error:Error){const rows=[,error];const entries=rows;return entries.reduce(acc=>acc)?.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'named-quiet-sparse-first-present',
    source:
      'function frames(error:Error){const rows=[,{stack:"fixed"},error];return rows.reduce(acc=>acc)?.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'reduce',
    id: 'named-quiet-sparse-reverse-first-present',
    source:
      'function frames(error:Error){const rows=[error,{stack:"fixed"},,];return rows.reduceRight(acc=>acc)?.stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'reduce',
    id: 'reduce-sole-error',
    source: 'function frames(error:Error){return [error].reduce(value=>value).stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'reduce-right-sole-error',
    source: 'function frames(error:Error){return [error].reduceRight(value=>value).stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'reduce-initial-empty',
    source: 'function frames(error:Error){return ([]as unknown[]).reduce(()=>({}),error).stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'reduce-callback-error',
    source: 'function frames(error:Error){return [0,1].reduce(()=>error,0as any).stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'reduce-borrowed-call',
    source:
      'function frames(error:Error){return Array.prototype.reduce.call([error],(value:any)=>value).stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'reduce-typed-input',
    source: 'function frames(values:Error[]){return values.reduce(value=>value).stack;}',
    invocation: 'frames([new Error("ours")])',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'reduce-callback-data',
    source:
      'function frames(error:Error){return [error].reduce(()=>({stack:"fixed"}),{stack:"initial"}).stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'reduce',
    id: 'reduce-own-data',
    source:
      'function frames(error:Error){const values=[error];values.reduce=()=>({stack:"fixed"}as any);return values.reduce(()=>error).stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'reduce-local-words',
    source: 'function frames(){return [new Error("fixed")].reduce(value=>value).message;}',
    invocation: 'frames()',
    refused: false,
  },
  {
    group: 'reduce',
    id: 'reduce-data-empty',
    source:
      'function frames(error:Error){return ([]as unknown[]).reduce(()=>error,{stack:"fixed"}).stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
  {
    group: 'reduce',
    id: 'reduce-local-callback-frames',
    source: 'function frames(){return [0].reduce(()=>new Error("fixed"),{}as any).stack;}',
    invocation: 'frames()',
    refused: true,
  },
  {
    group: 'reduce',
    id: 'reduce-right-current-data',
    source:
      'function frames(error:Error){return [{stack:"fixed"},error].reduceRight((_acc,current)=>current).stack;}',
    invocation: 'frames(new Error("ours"))',
    refused: false,
  },
];

describe('native array reduce readers', () => {
  it.each(CASES)('$id', ({ source, refused }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'array-reduce.ts', source);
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

describe('native array reduce shared', () => {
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

function reductionOf(reader: Node | undefined) {
  assert(reader !== undefined && isFunctionDeclaration(reader));
  const read = reader.body?.statements.at(-1);
  assert(read !== undefined && isReturnStatement(read));
  const { expression } = read;
  assert(expression !== undefined && isPropertyAccessExpression(expression));
  assert(
    isCallExpression(expression.expression),
    'Expected an immediate read of a reduction result.',
  );
  return expression.expression;
}

describe('source-known native reduction proofs', () => {
  it('follows an accumulator alias in a source-resolved declaration', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'reducer.ts',
      `function keep(accumulator: { label: string }) {
        const alias = accumulator;
        return alias;
      }
      function read(initial: { label: string }) { return [0].reduce(keep, initial).label; }`,
    );
    const [fn, reader] = parsed.sourceFile.statements;
    assert(
      fn !== undefined && isFunctionDeclaration(fn),
      'Expected the source declaration of the reducer.',
    );

    const result = framedArrayReduction(
      reductionOf(reader),
      { error: (value) => isIdentifier(value) && value.text === 'initial', typed: () => false },
      () => [fn],
    );

    expect(result).toBe(true);
  });

  it('requires the quiet proof before tracking a projected parameter default', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'reducer.ts',
      `function observe() { return undefined; }
      function read() {
        const sample = { label: 'fixed' };
        const prior = observe();
        return [0].reduce((accumulator = { item: sample }) => accumulator.item, prior).label;
      }`,
    );
    const result = framedArrayReduction(
      reductionOf(parsed.sourceFile.statements.at(-1)),
      {
        error: (value, keys) =>
          value.getText(parsed.sourceFile) === '{ item: sample }' && keys?.join('.') === 'item',
        typed: () => false,
      },
      undefined,
      { projectMembers: true },
    );

    expect(result).toBe(false);
  });
});
