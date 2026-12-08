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

/** A for await loop over a sync iterable adopts each element, reading an object's then property before it suspends. */
const OMITTED = [
  [
    'async function lookup(){for await (const item of [{get then(){value={};return undefined}}]){void item}};lookup()',
    false,
  ],
  [
    'const pending={get then(){value={};return undefined}};async function lookup(){for await (const item of [pending]){void item}};lookup()',
    false,
  ],
  [
    'function reset(){value={}};async function lookup(){for await (const item of [1,"a",{label:1}]){void item}};lookup()',
    true,
  ],
  [
    'function reset(){value={}};async function lookup(){for (const item of [{get then(){value={};return undefined}}]){void item}};lookup()',
    true,
  ],
] as const;

const FROZEN = [
  [
    'class Outer{constructor(value?:object){async function lookup(){for await (const item of [{get then(){value=input;return undefined}}]){void item}} lookup(); return new Inner(value);}}',
    'new Outer()',
    true,
  ],
  [
    'class Outer{constructor(value?:unknown){async function lookup(){for await (const item of [{get then(){value=input;return undefined}}]){void item}} return new Box(...[lookup(), value]);}}',
    'new Outer()',
    true,
  ],
  [
    'class Outer{constructor(value?:object){function reset(){value={}} async function lookup(){for await (const item of [1,2]){void item}} lookup(); return new Inner(value);}}',
    'new Outer()',
    false,
  ],
  [
    'async function lookup(){for await (const item of [1,2]){void item}}',
    'new Box(...[lookup()])',
    false,
  ],
] as const;

describe('for await over an array literal', () => {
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
