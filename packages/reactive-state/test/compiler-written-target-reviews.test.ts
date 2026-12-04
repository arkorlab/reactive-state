import {
  type Node,
  isBinaryExpression,
  isExpressionStatement,
  isForOfStatement,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { installedArrayWrite } from '../src/compiler/array-installed-accessors.ts';
import { keptWrite } from '../src/compiler/settled.ts';
import { isWrittenAt } from '../src/compiler/shared-import-writes.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('shared targets of native writes', () => {
  it.each([
    ['whole clone options', 'structuredClone({}, shared);', true],
    ['imported transfer list', 'structuredClone({}, {transfer:shared});', true],
    ['imported transfer element', 'structuredClone({}, {transfer:[shared]});', true],
    ['clone input without transfer', 'structuredClone(shared, {});', false],
    ['other options field', 'structuredClone(0,{other:shared,transfer:[]});', false],
    ['non-native clone', 'function structuredClone(){} structuredClone({},shared);', false],
    ['unchanged let alias', 'let assign=Object.assign; assign(shared,{});', true],
    ['unchanged var alias', 'var copy=Object.assign; const assign=copy; assign(shared,{});', true],
    ['destructured native alias', 'let {assign}=Object; assign(shared,{});', true],
    ['changed native alias', 'let assign=Object.assign;assign=local;assign(shared,{});', false],
    ['read-only native source', 'let assign=Object.assign; assign({},shared);', false],
    [
      'unrelated local method',
      'const Object={assign(){}}; let assign=Object.assign;assign(shared,{});',
      false,
    ],
    [
      'loop member and local stream',
      'async function read(){const stream=new ReadableStream();for await(shared.last of stream){}}',
      true,
    ],
    [
      'destructured loop member and local stream',
      'async function read(){const stream=new ReadableStream();for await([shared.last] of stream){}}',
      true,
    ],
  ] as const)('%s', (_name, code, written) => {
    using api = openTypeScript();
    using module = parseModule(api, 'target.ts', `import { shared } from './state'; ${code}`);
    const pending: Node[] = [...module.sourceFile.statements];
    let found = false;
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isIdentifier(node) && node.text === 'shared') found ||= isWrittenAt(node);
      node.forEachChild((child) => {
        pending.push(child);
      });
    }

    expect(found).toBe(written);
  });

  it.each([
    [
      'module binding',
      'let latest;async function run(){const stream=new ReadableStream();for await(latest of stream){}}',
      'latest',
    ],
    [
      'module stream',
      'const stream=new ReadableStream();async function run(){let latest;for await(latest of stream){}}',
      'stream',
    ],
    [
      'loop declaration',
      'const stream=new ReadableStream();async function run(){for await(const latest of stream){}}',
      'stream',
    ],
    [
      'local receiver and binding',
      'async function run(){let latest; const stream=new ReadableStream();for await(latest of stream){}}',
      undefined,
    ],
  ] as const)('retains the %s during async stream iteration', (_name, code, expected) => {
    using api = openTypeScript();
    using module = parseModule(api, 'loop.ts', code);
    const pending: Node[] = [...module.sourceFile.statements];
    let name: string | undefined;
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isForOfStatement(node)) name = keptWrite(node)?.text;
      node.forEachChild((child) => {
        pending.push(child);
      });
    }

    expect(name).toBe(expected);
  });

  it.each([
    ['captured array', 'values[0].count=5', true],
    ['captured alias', 'alias[0].count=5', true],
    ['mutated child', 'values[0].tags.push(5)', true],
    ['captured first element', 'const first=values[0];first.count++', true],
    ['native mutation of an element', 'Object.assign(values[0], {count:1})', true],
    ['array shell alone', 'values[0]={}', false],
    ['other array', 'other[0].count=5', false],
    ['unreached assignment', 'if(false)values[0].count=5', false],
    ['lexical receiver', 'this[0].count=5', false],
    ['deferred nested body', 'const later=()=>{values[0].count=5}', false],
  ] as const)('reads an arrow setter writing %s', (_name, body, expected) => {
    using api = openTypeScript();
    using module = parseModule(
      api,
      'setters.ts',
      `const values=[{count:0,tags:[]}];const alias=values,other=[{}];
       Object.defineProperty(values,'join',{set:()=>{${body}}}); values.join=1;`,
    );
    const last = module.sourceFile.statements.at(-1);
    assert(
      last !== undefined && isExpressionStatement(last) && isBinaryExpression(last.expression),
    );
    const target = last.expression.left;
    assert(isPropertyAccessExpression(target));

    expect(installedArrayWrite(target.expression, last.expression)).toBe(expected);
  });
});
