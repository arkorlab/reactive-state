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

/** An await or async return of an always-primitive result never reads a then property. */
const OMITTED = [
  ['function reset(){value={}}async function lookup(){await (1+2)}lookup()', true],
  ['function reset(){value={}}async function lookup(){return 1+2}lookup()', true],
  ['function reset(){value={}}const total=1+2;async function lookup(){return total}lookup()', true],
  ['function reset(){value={}}const lookup=async()=>!value;lookup()', true],
  ['function reset(){value={}}async function lookup(){return typeof value}lookup()', true],
  [
    'function reset(){value={}}async function lookup(){return {get then(){value={};return undefined}}}lookup()',
    false,
  ],
] as const;

const FROZEN = [
  [
    'class Outer{constructor(value?:object){function reset(){value={}} async function lookup(){return 1+2} lookup(); return new Inner(value);}}',
    'new Outer()',
    false,
  ],
  ['async function lookup(){return 1+2}', 'new Box(...[lookup()])', false],
  ['async function lookup(){await (1+2)}', 'new Box(...[lookup()])', false],
  [
    'async function lookup(options:unknown){await (1+2);return options}',
    'new Box(...[lookup(1)])',
    true,
  ],
] as const;

describe('awaiting or returning a primitive result from an async helper', () => {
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
