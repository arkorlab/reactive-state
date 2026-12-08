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

/**
 * A named array's endpoint slots stay exact only where the reducer cannot change the array: a
 * reducer that receives it as its fourth argument may truncate or reorder it before its result.
 */
const ROWS = '[{stack:"fixed"},error,{stack:"fixed"}]';
const CASES = [
  {
    id: 'truncated-through-the-array-parameter',
    body: `const rows=${ROWS};return rows.reduce((acc,cur,i,array)=>(array.length=2,cur)).stack;`,
    refused: true,
  },
  {
    id: 'popped-through-the-array-parameter',
    body: `const rows=${ROWS};return rows.reduce((acc,cur,i,array)=>(array.pop(),cur)).stack;`,
    refused: true,
  },
  {
    id: 'seeded-truncated-through-the-array-parameter',
    body: `const rows=${ROWS};return rows.reduce((acc,cur,i,array)=>(array.length=2,cur),{stack:"seed"}).stack;`,
    refused: true,
  },
  {
    id: 'right-shifted-through-the-array-parameter',
    body: `const rows=${ROWS};return rows.reduceRight((acc,cur,i,array)=>(array.shift(),cur)).stack;`,
    refused: true,
  },
  {
    id: 'truncated-through-arguments',
    body: `const rows=${ROWS};return rows.reduce(function(acc,cur){arguments[3].length=2;return cur;}).stack;`,
    refused: true,
  },
  {
    id: 'truncated-through-a-rest-parameter',
    body: `const rows=${ROWS};return rows.reduce((...all)=>(all[3].length=2,all[1])).stack;`,
    refused: true,
  },
  {
    id: 'truncated-through-the-name',
    body: `const rows=${ROWS};return rows.reduce((acc,cur)=>(rows.length=2,cur)).stack;`,
    refused: true,
  },
  {
    id: 'array-parameter-read-keeps-every-slot',
    body: `const rows=${ROWS};return rows.reduce((acc,cur,i,array)=>(array.length,cur)).stack;`,
    refused: true,
  },
  {
    id: 'quiet-reducer-returns-the-last',
    body: `const rows=${ROWS};return rows.reduce((acc,cur)=>cur).stack;`,
    refused: false,
  },
  {
    id: 'quiet-reducer-with-an-index-returns-the-last',
    body: `const rows=${ROWS};return rows.reduce((acc,cur,i)=>cur).stack;`,
    refused: false,
  },
  {
    id: 'quiet-reducer-returns-the-first',
    body: `const rows=${ROWS};return rows.reduceRight((acc,cur)=>cur).stack;`,
    refused: false,
  },
  {
    id: 'quiet-reducer-keeps-the-accumulator',
    body: `const rows=${ROWS};return rows.reduce(acc=>acc).stack;`,
    refused: false,
  },
] as const;

describe('reducers that may change their receiver', () => {
  it.each(CASES)('$id', ({ body, refused }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'reducer.ts', `function frames(error:Error){${body}}`);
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

describe('reducers that may change their receiver, shared', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$id', async ({ body, refused }) => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        `function frames(error:Error){${body}}`,
        "export function normalizeFilter(value:string):TodoFilter{return String(frames(new Error(\"ours\"))).length>40?'all':value==='active'||value==='done'?value:'all';}",
      ].join('\n'),
    });
    apps.push(app);
    const reasons = compile(app).refusals.map((item) => item.reason);
    const shared = expect.stringContaining('a shared module that answers otherwise');

    expect(reasons).toStrictEqual(refused ? [shared] : []);
  });
});

function reductionOf(reducer: string) {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'reducer.ts',
    `${reducer}
    function frames(error: Error) { const rows = ${ROWS}; return rows.reduce(pick).stack; }`,
  );
  const [fn, reader] = parsed.sourceFile.statements;
  assert(fn !== undefined && isFunctionDeclaration(fn), 'Expected the reducer declaration.');
  assert(reader !== undefined && isFunctionDeclaration(reader), 'Expected the reader.');
  const statement = reader.body?.statements.at(-1);
  assert(statement !== undefined && isReturnStatement(statement), 'Expected a return.');
  const { expression } = statement;
  assert(expression !== undefined && isPropertyAccessExpression(expression), 'Expected a read.');
  assert(isCallExpression(expression.expression), 'Expected a reduction.');

  return framedArrayReduction(
    expression.expression,
    { error: (value) => isIdentifier(value) && value.text === 'error', typed: () => false },
    () => [fn],
  );
}

/** A reducer the caller resolves is judged on its own parameters, as one written in the call is. */
describe('reducers resolved by their callers', () => {
  it('keeps every slot for a declaration that takes the array', () => {
    expect(
      reductionOf(
        'function pick(acc: any, cur: any, i: number, array: any[]) { array.length = 2; return cur; }',
      ),
    ).toBe(true);
  });

  it('keeps the endpoint slots for a declaration that does not', () => {
    expect(reductionOf('function pick(acc: any, cur: any, i: number) { return cur; }')).toBe(false);
  });
});
