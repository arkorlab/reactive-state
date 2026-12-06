import {
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isMethodDeclaration,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { runsPerCall } from '../src/compiler/kept-code.ts';
import { isKept, runsPerCall as keptRunsPerCall } from '../src/compiler/kept.ts';
import { numericKey } from '../src/compiler/native-prototype-numeric-keys.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { arrayOrigins, fixedElements } from '../src/compiler/write-array-origins.ts';
import { declaringOf, initializedBy } from '../src/compiler/write-declarations.ts';
import { memberPatternTargets } from '../src/compiler/write-member-patterns.ts';
import { staticName, staticOwner } from '../src/compiler/write-statics.ts';
import { writtenBy } from '../src/compiler/written.ts';

/** Collects parse-only AST nodes in source order for direct checks of staged readers. */
function nodesOf(root: Node): readonly Node[] {
  const nodes: Node[] = [];
  const visit = (node: Node): void => {
    nodes.push(node);
    node.forEachChild(visit);
  };
  root.forEachChild(visit);
  return nodes;
}

describe('write origins of lexical bindings', () => {
  it.each(['source', '() => source'])('reads the outer binding in a default of %s', (value) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'bindings.ts',
      `const source = 'outer'; function load(arg = ${value}) { var source = 'body'; return source; }`,
    );
    const declarations = nodesOf(parsed.sourceFile).flatMap((node) => {
      if (!isIdentifier(node) || node.text !== 'source' || isVariableDeclaration(node.parent))
        return [];
      const declaration = declaringOf(node)?.variable;
      return [declaration?.initializer?.getText()];
    });

    expect(declarations).toStrictEqual(["'outer'", "'body'"]);
  });

  it.each([
    { head: '[...tail]', keys: [undefined], rest: true },
    { head: '{ ...tail }', keys: [undefined], rest: true },
    { head: '[tail]', keys: [undefined, '0'], rest: undefined },
    { head: '[head, ...tail]', keys: [undefined], rest: true },
    { head: '[head, ...[tail]]', keys: [undefined, undefined], rest: undefined },
  ])('describes the value declared by a loop head of $head', ({ head, keys, rest }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'binding.ts', `for (const ${head} of rows) {}`);
    const binding = nodesOf(parsed.sourceFile).find((node) => isVariableDeclaration(node));
    assert(binding !== undefined && isVariableDeclaration(binding));
    const initialized = initializedBy(binding, 'tail');

    expect(initialized).toHaveLength(1);
    expect(initialized[0]?.keys).toStrictEqual(keys);
    expect(initialized[0]?.rest).toBe(rest);
  });
});

describe('a file with several named literal arrays', () => {
  it('tracks the exposure of each lexical array independently', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'arrays.ts',
      'const rows = [{ label: 1 }]; rows[0].label; function nested() { const rows = [{ label: 2 }]; consume(rows); }',
    );
    const arrays = nodesOf(parsed.sourceFile).filter((node) => isArrayLiteralExpression(node));

    expect(arrays.map((array) => fixedElements(array))).toStrictEqual([true, false]);
  });

  it('skips holes while retaining the positions of present entries', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'array.ts', 'const rows = [, entry]; rows[1].label;');
    const array = nodesOf(parsed.sourceFile).find((node) => isArrayLiteralExpression(node));
    assert(array !== undefined && isArrayLiteralExpression(array));

    expect(arrayOrigins(array, ['0'])).toStrictEqual([]);
    expect(arrayOrigins(array, ['1']).map(({ value }) => value.getText())).toStrictEqual(['entry']);
    expect(arrayOrigins(array, ['unknown']).map(({ value }) => value.getText())).toStrictEqual([
      'entry',
    ]);
  });
});

describe('sources written by a member pattern', () => {
  it.each([
    { source: '({ label } = provided);', targets: [['label', [[['label'], 'provided']]]] },
    {
      source: '({ label = fallback } = provided);',
      targets: [
        [
          'label',
          [
            [['label'], 'provided'],
            [[], 'fallback'],
          ],
        ],
      ],
    },
    {
      source: '[label, label] = provided;',
      targets: [
        ['label', [[['0'], 'provided']]],
        ['label', [[['1'], 'provided']]],
      ],
    },
    {
      source: '[head, ...[tail]] = provided;',
      targets: [
        ['head', [[['0'], 'provided']]],
        ['tail', [[[undefined], 'provided']]],
      ],
    },
  ])('records selected sources in assignment order for $source', ({ source, targets }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'assignment.ts', source);
    const assignment = nodesOf(parsed.sourceFile).find((node) => isBinaryExpression(node));
    assert(assignment !== undefined && isBinaryExpression(assignment));
    const found = memberPatternTargets(assignment.left, assignment.right);

    expect(
      found.map(({ target, values }) => {
        const selected = values.map(({ keys, value }) => [keys, value.getText()]);
        return [target.getText(), selected];
      }),
    ).toStrictEqual(targets);
  });
});

describe('when a class member runs', () => {
  it.each([
    { code: '[key()]() {}', deferred: false },
    { code: '@decorate() method() {}', deferred: false },
    { code: 'method(@decorate(value()) param) {}', deferred: false },
    { code: 'method(param = value()) {}', deferred: true },
    { code: 'method() { consume(); }', deferred: true },
  ])('classifies $code', ({ code, deferred }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'class.ts', `class Example { ${code} }`);
    const call = nodesOf(parsed.sourceFile).find((node) => isCallExpression(node));
    assert(call !== undefined);

    expect(runsPerCall(call)).toBe(deferred);
    expect(keptRunsPerCall(call)).toBe(deferred);
  });

  it.each([
    { code: "['choice' + ++count]() {}", kept: false },
    { code: '@decorate(++count) choice() {}', kept: false },
    { code: 'choice(@decorate(++count) param) {}', kept: false },
    { code: 'choice(param = ++count) {}', kept: true },
    { code: 'choice() { ++count; }', kept: true },
  ])('classifies retained state written in $code', ({ code, kept }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'class.ts',
      `function makeChoice() { let count = 0; return class Choice { ${code} }; } const choice = makeChoice();`,
    );
    const count = nodesOf(parsed.sourceFile).find(
      (node) => isIdentifier(node) && node.text === 'count' && !isVariableDeclaration(node.parent),
    );
    assert(count !== undefined && isIdentifier(count));

    expect(isKept(count, writtenBy)).toBe(kept);
  });

  it('only names members that shadow a base static member', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'class.ts', 'class Example { static title() {} label() {} }');
    const methods = nodesOf(parsed.sourceFile).filter((node) => isMethodDeclaration(node));

    expect(methods.map((method) => staticName(method))).toStrictEqual(['title', undefined]);
  });

  it('keeps the outer static receiver in a nested class key and base expression', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'class.ts',
      'class Outer { static value = class Inner extends this.Base { [this.name]() {} static label = this.local; }; }',
    );
    const owners = nodesOf(parsed.sourceFile).flatMap((node) => {
      return node.kind === SyntaxKind.ThisKeyword && isExpression(node)
        ? [staticOwner(node)?.name?.text]
        : [];
    });

    expect(owners).toStrictEqual(['Outer', 'Outer', 'Inner']);
  });
});

describe('numeric keys taken by a closed set of calls', () => {
  it.each([
    { source: 'function load(key) { return rows[key]; } load(1);', numeric: false },
    { source: 'const load = (key) => rows[key]; load(1);', numeric: false },
    { source: 'export {}; function load(key) { return rows[key]; } load(1);', numeric: true },
    {
      source: 'function render() { function load(key) { return rows[key]; } return load(1); }',
      numeric: true,
    },
    {
      source:
        'function render() { function load(key, key) { return rows[key]; } return load(1, "label"); }',
      numeric: false,
    },
  ])('classifies the key in $source', ({ numeric, source }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'script.js', source);
    const access = nodesOf(parsed.sourceFile).find((node) => isElementAccessExpression(node));
    assert(access !== undefined && isElementAccessExpression(access));

    expect(numericKey(access.argumentExpression)).toBe(numeric);
  });
});
