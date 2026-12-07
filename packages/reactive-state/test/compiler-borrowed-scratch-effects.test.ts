import { isCallExpression, isExpressionStatement, isFunctionDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { keptMethodWrite } from '../src/compiler/settled.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('writes from a method called with a fresh plain receiver', () => {
  it.each([
    [
      'method recursion',
      'read(again=true) { return again ? this.read.call({},false) : 1; }',
      false,
    ],
    [
      'recursion with retained mutation',
      'read(again=true) { this.n++; return again ? this.read.call({},false) : 1; }',
      true,
    ],
    [
      'local assign',
      'bump() { return Object.assign(this,{n:1}).n; } read(){ return this.bump.call({n:0}); }',
      false,
    ],
    [
      'local assign through an alias',
      'bump() { const receiver=this; return Object.assign(receiver,{n:1}).n; } read(){ return this.bump.call({n:0}); }',
      false,
    ],
    [
      'nested assign',
      'bump() { return Object.assign(this.child,{n:1}); } read(){ return this.bump.call({child:shared}); }',
      true,
    ],
    [
      'opaque source',
      'bump() { return Object.assign(this,source); } read(){ return this.bump.call({n:0}); }',
      true,
    ],
    [
      'retained target',
      'bump() { return Object.assign(this,{n:1}); } read(){ return this.bump.call(this); }',
      true,
    ],
  ] as const)('%s', (_name, methods, changed) => {
    using api = openTypeScript();
    using module = parseModule(
      api,
      'counter.ts',
      `class Counter { n=0; ${methods} } const counter=new Counter(); export function run(){counter.read();}`,
    );
    const run = module.sourceFile.statements.at(-1);
    assert(run !== undefined && isFunctionDeclaration(run));
    const last = run.body?.statements[0];
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(keptMethodWrite(last.expression)?.text).toBe(changed ? 'counter' : undefined);
  });
});
