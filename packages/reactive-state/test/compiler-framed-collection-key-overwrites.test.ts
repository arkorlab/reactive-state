import type { Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { framedRead } from '../src/compiler/framed.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
const reviewCases = [
  {
    id: 'redeclared-array-map-prototype',
    source:
      "function frames(error:Error){var proto=Array.prototype;var proto=Map.prototype;proto.get=()=>error;return new Map([['safe',{stack:'fixed'}]]).get('safe')!.stack}",
    invocation: 'frames(new Error())',
    refused: true,
  },
  {
    id: 'array-alias-preserves-map-lookup',
    source:
      "function frames(){let proto=Array.prototype;const inspect=Object.getOwnPropertyDescriptor(proto,'values');return inspect ? new Map([['safe',{stack:'fixed'}]]).get('safe')!.stack : ''}",
    invocation: 'frames()',
    refused: false,
  },
  {
    id: 'reassigned-array-map-prototype',
    source:
      "function frames(error:Error){let proto=Array.prototype;proto=Map.prototype;proto.get=()=>error;return new Map<string,Error|{stack:string}>([['safe',{stack:'fixed'}]]).get('safe')!.stack}",
    invocation: 'frames(new Error())',
    refused: true,
  },
  {
    id: 'boolean-key-overwrite',
    source:
      'function frames(error:Error){return new Map<unknown,Error|{stack:string}>([[true,error],[true,{stack:"fixed"}]]).forEach(value=>value.stack!.includes("Firefox"));}',
    invocation: 'frames(new Error())',
    refused: false,
  },
  {
    id: 'null-key-overwrite',
    source:
      'function frames(error:Error){return new Map<unknown,Error|{stack:string}>([[null,error],[null,{stack:"fixed"}]]).forEach(value=>value.stack!.includes("Firefox"));}',
    invocation: 'frames(new Error())',
    refused: false,
  },
  {
    id: 'undefined-key-overwrite',
    source:
      'function frames(error:Error){return new Map<unknown,Error|{stack:string}>([[undefined,error],[undefined,{stack:"fixed"}]]).forEach(value=>value.stack!.includes("Firefox"));}',
    invocation: 'frames(new Error())',
    refused: false,
  },
  {
    id: 'primitive-key-types-stay-distinct',
    source:
      'function frames(error:Error){return new Map<unknown,Error|{stack:string}>([[true,error],["true",{stack:"fixed"}]]).forEach(value=>value.stack!.includes("Firefox"));}',
    invocation: 'frames(new Error())',
    refused: true,
  },
] as const;

describe('native collection primitive key overwrites', () => {
  const { apps, compile } = compilerApplications();

  it.each(reviewCases)('$id reader', ({ source, refused }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'native-values.ts', source);

    expect(readsFrames(parsed.sourceFile)).toBe(refused);
  });

  it.each(reviewCases)('$id actual shared', async ({ source, invocation, refused }) => {
    const app = await application({
      'domain/todo-filter.ts': [
        "import type { TodoFilter } from '@/navigation';",
        source,
        `export function normalizeFilter(value:string):TodoFilter{return String(${invocation}).length>40?'all':value==='active'||value==='done'?value:'all';}`,
      ].join('\n'),
    });
    apps.push(app);
    const reasons = compile(app).refusals.map((refusal) => refusal.reason);
    const shared = expect.stringContaining('a shared module that answers otherwise');

    expect(reasons).toStrictEqual(refused ? [shared] : []);
  });
});

function readsFrames(root: Node): boolean {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (framedRead(node) !== undefined) return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}
