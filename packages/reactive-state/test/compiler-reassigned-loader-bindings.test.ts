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
      label: 'is replaced by an assignment statement written in parentheses',
      body: 'let {make}={make:createRequire}; (make=local); make(import.meta.url)(name);',
      runtime: false,
    },
    {
      label: 'stays a loader factory when only a sibling of the pattern is assigned',
      body: 'let {make,other}={make:createRequire,other:0}; other=1; make(import.meta.url)(name);',
      runtime: true,
    },
    {
      label: 'stays a loader factory when a sibling of an array pattern is assigned',
      body: 'let [make,other]=[createRequire,0]; other=1; make(import.meta.url)(name);',
      runtime: true,
    },
    {
      label: 'is no loader factory when its own assignment follows a sibling',
      body: 'let {make,other}={make:createRequire,other:0}; other=1; make=local; make(import.meta.url)(name);',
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

/**
 * Whether a plain assignment replaced a destructured loader before the call is read from the
 * module's indexed assignments of the name, so a call of a local function costs what it did before:
 * a name nothing assigns is one lookup, and an assigned one costs its assignments, however many
 * statements surround the calls.
 */
const CALLS = 16_000;
const SECONDS_PER_RUN = 30_000;

describe('the calls of a local name in a module that imports node:module', () => {
  it.each([
    { label: 'a constant nothing assigns', declared: 'const local = () => 1;', call: 'local();' },
    {
      label: 'a destructured name assigned once',
      declared: 'let {local} = {local: () => 1}; local = () => 2;',
      call: 'local();',
    },
  ])(
    'are read in time proportional to their count for $label',
    ({ declared, call }) => {
      const source = [imported, declared, ...Array.from({ length: CALLS }, () => call)].join('\n');
      using api = openTypeScript();
      using parsed = parseModule(api, 'module.ts', source);
      const calls: Node[] = [];
      const walk = (node: Node): void => {
        if (isCallExpression(node)) calls.push(node);
        node.forEachChild(walk);
      };
      walk(parsed.sourceFile);

      const started = performance.now();
      const loads = calls.filter((each) => loadsRuntimeModule(each));
      const elapsed = performance.now() - started;

      expect(loads).toHaveLength(0);
      expect(elapsed).toBeLessThan(2000);
    },
    SECONDS_PER_RUN,
  );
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
