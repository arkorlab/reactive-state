import { type CallExpression, isCallExpression, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { globalCallOf } from '../src/compiler/written-arguments.ts';
import { writtenArgumentBy, writtenBy } from '../src/compiler/written.ts';

const DECLARED = 'declare const flag:boolean,buf:ArrayBuffer,shared:object;';

function lastCall(root: Node): CallExpression | undefined {
  const pending: Node[] = [root];
  let found: CallExpression | undefined;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isCallExpression(node) && (found === undefined || node.pos > found.pos)) found = node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/** What the last call of the source is, as a global's function, and what it writes beside it. */
function answered(source: string): {
  readonly path: string | undefined;
  readonly written: readonly string[];
} {
  using api = openTypeScript();
  using parsed = parseModule(api, 'alias.ts', `${DECLARED}${source}`);
  const call = lastCall(parsed.sourceFile);
  if (call === undefined) throw new Error('The source holds no call.');
  const by = writtenBy(call);
  return {
    path: globalCallOf(call)?.path,
    written: [
      ...new Set(
        [...(by === undefined ? [] : [by]), ...writtenArgumentBy(call)].map((node) =>
          node.getText(),
        ),
      ),
    ],
  };
}

describe('a native function a name keeps and code may give another', () => {
  it.each([
    [
      'a branch before the call',
      'let clone=structuredClone;if(flag)clone=(value:unknown)=>value;clone(0,{transfer:[buf]});',
      'structuredClone',
      ['buf'],
    ],
    [
      'an assignment after the call',
      'let clone=structuredClone;clone(0,{transfer:[buf]});clone=(value:unknown)=>value;',
      'structuredClone',
      ['buf'],
    ],
    [
      'a branch before a call that writes its first argument',
      'let assign=Object.assign;if(flag)assign=(target:unknown)=>target;assign(shared,{});',
      'Object.assign',
      ['shared'],
    ],
    [
      'a branch before a bound call',
      'let assign=Object.assign.bind(null,shared);if(flag)assign=(source:unknown)=>source;assign({});',
      'Object.assign',
      ['shared'],
    ],
  ] as const)('is the native one where %s leaves it', (_name, source, path, written) => {
    expect(answered(source)).toStrictEqual({ path, written });
  });

  it.each([
    [
      'an alias nothing assigns',
      'const clone=structuredClone;clone(0,{transfer:[buf]});',
      'structuredClone',
      ['buf'],
    ],
    [
      'an alias assigned before the call, on every path',
      'let clone=structuredClone;clone=(value:unknown)=>value;clone(0,{transfer:[buf]});',
      undefined,
      [],
    ],
    [
      'an alias assigned before a call that writes its first argument',
      'let assign=Object.assign;assign=(target:unknown)=>target;assign(shared,{});',
      undefined,
      [],
    ],
  ] as const)('stays as it was for %s', (_name, source, path, written) => {
    expect(answered(source)).toStrictEqual({ path, written });
  });
});
