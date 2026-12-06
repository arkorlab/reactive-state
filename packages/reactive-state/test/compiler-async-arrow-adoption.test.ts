import {
  type CallExpression,
  isCallExpression,
  isClassDeclaration,
  isConstructorDeclaration,
  isExpressionStatement,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';
import { API } from 'typescript/sync';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';

import { metadataArguments, omittedArgument } from '../src/compiler/input-bindings.ts';
import { inputMetadata } from '../src/compiler/input-metadata.ts';

const INNER = 'class Inner { constructor(value: unknown = []) { return value as Inner; } }';
const BOX =
  'class Box { constructor(label: unknown, items: unknown = []) { return items as Box; } }';

/** An async arrow adopts its body's value even when the body is a binary expression that converts nothing. */
const OMITTED = [
  ['const lookup=async()=>undefined||{get then(){value={};return undefined}};lookup()', false],
  ['const lookup=async()=>(0,{get then(){value={};return undefined}});lookup()', false],
  ['function reset(){value={}};const lookup=async()=>1+2;lookup()', true],
  ['function reset(){value={}};const lookup=async()=>undefined||1;lookup()', true],
  ["function reset(){value={}};const lookup=async()=>undefined??'ready';lookup()", true],
  ['function reset(){value={}};async function lookup(){return undefined||1};lookup()', true],
  [
    'const lookup=async(cached?:object)=>cached??{get then(){value={};return undefined}};lookup()',
    false,
  ],
] as const;

const FROZEN = [
  [
    'class Outer{constructor(value?:object){const lookup=async()=>undefined||{get then(){value=input;return undefined}}; lookup(); return new Inner(value);}}',
    'new Outer()',
    true,
  ],
  [
    'class Outer{constructor(value?:unknown){const lookup=async()=>undefined||{get then(){value=input;return undefined}}; return new Box(...[lookup(), value]);}}',
    'new Outer()',
    true,
  ],
  ['const lookup=async()=>undefined||1', 'new Box(...[lookup()])', false],
] as const;

describe('async helpers that settle with a logical or comma expression', () => {
  let api: API;

  beforeAll(() => {
    api = new API({ cwd: process.cwd() });
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.each(OMITTED)('keeps the omitted constructor argument across %s: %s', (before, expected) => {
    using parsed = api.createSourceFile(
      'forwarding.ts',
      `class Outer { constructor(value?: object) { ${before}; consume(value); } }`,
    );
    const outer = parsed.sourceFile.statements.at(-1);
    assert(outer !== undefined && isClassDeclaration(outer));
    const constructor = outer.members[0];
    assert(constructor !== undefined && isConstructorDeclaration(constructor));
    const forwarded = constructor.body?.statements.at(-1);
    assert(
      forwarded !== undefined &&
        isExpressionStatement(forwarded) &&
        isCallExpression(forwarded.expression),
    );

    const bindings = metadataArguments(constructor, [], new Map());

    expect(omittedArgument(forwarded.expression.arguments[0], bindings)).toBe(expected);
  });

  it.each(FROZEN)('reads the flags after %s in %s: refused %s', (setup, construction, refused) => {
    using parsed = api.createSourceFile(
      'frozen.ts',
      `export function check(input: { n: number }): boolean { ${INNER} ${BOX} ${setup} return Object.isFrozen(${construction}); }`,
    );
    let target: CallExpression | undefined;
    const pending: Node[] = [parsed.sourceFile];
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      if (
        isCallExpression(at) &&
        isPropertyAccessExpression(at.expression) &&
        isIdentifier(at.expression.expression) &&
        at.expression.expression.text === 'Object'
      )
        target = at;
      at.forEachChild((child) => {
        pending.push(child);
      });
    }
    assert(target !== undefined);

    expect(inputMetadata(target) !== undefined).toBe(refused);
  });
});
