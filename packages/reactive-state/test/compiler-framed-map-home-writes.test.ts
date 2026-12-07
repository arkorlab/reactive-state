import {
  isCallExpression,
  isExpressionStatement,
  isIdentifier,
  isNewExpression,
  isVariableStatement,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { framedMapMutations } from '../src/compiler/framed-map-mutations.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('writes in a map’s source module', () => {
  it.each([
    {
      what: 'an unreferenced private helper',
      code: 'function refresh() { palette.set("shade", "blue"); }',
      values: [],
    },
    {
      what: 'a helper invoked by the source module',
      code: 'function refresh() { palette.set("shade", "blue"); } refresh();',
      values: ['"blue"'],
    },
    {
      what: 'a helper exported by its declaration',
      code: 'export function refresh() { palette.set("shade", "blue"); }',
      values: ['"blue"'],
    },
    {
      what: 'a helper exported by name',
      code: 'function refresh() { palette.set("shade", "blue"); } export { refresh as update };',
      values: ['"blue"'],
    },
  ])('finds possible writes from $what', ({ code, values }) => {
    using api = openTypeScript();
    using home = parseModule(api, 'palette.ts', `export const palette = new Map(); ${code}`);
    using caller = parseModule(
      api,
      'read.ts',
      'import { palette } from "./palette"; palette.get("shade");',
    );
    const origin = home.sourceFile.statements[0];
    const observation = caller.sourceFile.statements[1];
    assert(origin !== undefined && isVariableStatement(origin));
    assert(observation !== undefined && isExpressionStatement(observation));
    assert(isCallExpression(observation.expression));
    const binding = origin.declarationList.declarations[0];
    const construction = binding?.initializer;
    assert(binding !== undefined && construction !== undefined && isNewExpression(construction));

    const selected = { construction, bindings: new Set([binding]), sets: [] };
    const result = framedMapMutations(observation.expression, selected, {
      anyEntry: false,
      identity: (value) => (isIdentifier(value) && value.text === 'palette' ? selected : undefined),
      initial: [],
      key: observation.expression.arguments[0],
    });

    expect(result?.values.map((value) => value.getText())).toStrictEqual(values);
  });
});
