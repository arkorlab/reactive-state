import { isCallExpression, isIdentifier, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { loadsRuntimeModule } from '../src/compiler/native-prototype-globals.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const imported = "import {createRequire} from 'node:module'; ";

describe('a destructured loader factory the module replaces before the call', () => {
  it.each([
    {
      label: 'is a loader factory until it is replaced',
      body: 'let {make}={make:createRequire}; make(import.meta.url)(name);',
      runtime: true,
    },
    {
      label: 'is no loader factory after an unconditional replacement',
      body: 'let {make}={make:createRequire}; make=local; make(import.meta.url)(name);',
      runtime: false,
    },
    {
      label: 'is replaced through an array pattern too',
      body: 'let [make]=[createRequire]; make=local; make(import.meta.url)(name);',
      runtime: false,
    },
    {
      label: 'is replaced inside a block around the call',
      body: 'let {make}={make:createRequire}; { make=local; { make(import.meta.url)(name); } }',
      runtime: false,
    },
    {
      label: 'stays a loader factory when only one branch replaces it',
      body: 'let {make}={make:createRequire}; if (flag) make=local; make(import.meta.url)(name);',
      runtime: true,
    },
    {
      label: 'stays a loader factory when the replacement follows the call',
      body: 'let {make}={make:createRequire}; make(import.meta.url)(name); make=local;',
      runtime: true,
    },
    {
      label: 'stays a loader factory when a function replaces it',
      body: 'let {make}={make:createRequire}; function swap(){ make=local } swap(); make(import.meta.url)(name);',
      runtime: true,
    },
    {
      label: 'is a loader factory again when the replacement is the loader factory',
      body: 'let {make}={make:local}; make=createRequire; make(import.meta.url)(name);',
      runtime: true,
    },
    {
      label: 'is a loader factory where a var declaration runs after the replacement',
      body: 'make=local; var {make}={make:createRequire}; make(import.meta.url)(name);',
      runtime: true,
    },
    {
      label: 'is a loader factory in a copy made before the replacement',
      body: 'let {make}={make:createRequire}; const saved=make; make=local; saved(import.meta.url)(name);',
      runtime: true,
    },
  ])('$label', ({ body, runtime }) => {
    expect(loadsAt(`${imported}${body}`)).toBe(runtime);
  });
});

/** The createRequire handle call `x(url)(name)` the source ends in. */
function loadsAt(source: string): boolean {
  using api = openTypeScript();
  using parsed = parseModule(api, 'module.ts', source);
  const found: Node[] = [];
  const walk = (node: Node): void => {
    if (
      isCallExpression(node) &&
      isCallExpression(node.expression) &&
      node.arguments.length === 1 &&
      isIdentifier(node.arguments[0]!) &&
      node.arguments[0].text === 'name'
    )
      found.push(node);
    node.forEachChild(walk);
  };
  walk(parsed.sourceFile);
  if (found.length !== 1) throw new Error(`expected one handle call, found ${found.length}`);
  return loadsRuntimeModule(found[0]!);
}
