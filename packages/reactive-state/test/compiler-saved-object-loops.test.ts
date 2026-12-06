import { isCallExpression, isIdentifier, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { loadsRuntimeModule } from '../src/compiler/native-prototype-globals.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const saved =
  "import {createRequire} from 'node:module'; let box={nested:{make:local}}; const {nested}=box; if (flag) box.nested=other;";
const call = 'nested.make(import.meta.url)(name);';

describe('a member write below a read that a loop brings back to it', () => {
  it.each([
    {
      label: 'reaches a saved object the next pass reads',
      source: `${saved} for (const item of items) { ${call} box.nested.make=createRequire; }`,
      runtime: true,
    },
    {
      label: 'reaches it in a while loop',
      source: `${saved} while (more()) { ${call} box.nested.make=createRequire; }`,
      runtime: true,
    },
    {
      label: 'reaches it in a counting loop',
      source: `${saved} for (let index = 0; index < count; index += 1) { ${call} box.nested.make=createRequire; }`,
      runtime: true,
    },
    {
      label: 'is not reached when the holder took a fresh object before it',
      source: `${saved} for (const item of items) { ${call} box.nested={make:local}; box.nested.make=createRequire; }`,
      runtime: false,
    },
    {
      label: 'does not reach a read that no pass repeats',
      source: `${saved} ${call} box.nested.make=createRequire;`,
      runtime: false,
    },
    {
      label: 'does not reach the read from after the loop',
      source: `${saved} for (const item of items) { ${call} } box.nested.make=createRequire;`,
      runtime: false,
    },
    {
      label: 'does not reach the read when it names another member',
      source: `${saved} for (const item of items) { ${call} box.nested.other=createRequire; }`,
      runtime: false,
    },
    {
      label: 'does not reach a saved object each pass makes anew',
      source:
        "import {createRequire} from 'node:module'; for (const item of items) { let box={nested:{make:local}}; const {nested}=box; if (flag) box.nested=other; nested.make(import.meta.url)(name); box.nested.make=createRequire; }",
      runtime: false,
    },
  ])('$label', ({ source, runtime }) => {
    expect(loadsAt(source)).toBe(runtime);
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
