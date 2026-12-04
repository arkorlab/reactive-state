import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  type Node,
  type ObjectLiteralExpression,
  isVariableStatement,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { objectThisInputs } from '../src/compiler/event-object-this.ts';
import {
  addRestInputs,
  type RestInputs,
  resolverContainerReference,
} from '../src/compiler/event-resolver-containers.ts';
import { answersOf } from '../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('source-written event container inputs', () => {
  it.each([
    {
      setup: 'const tail = [{ resolve }];',
      signature: '...args: unknown[]',
      invoked: 'args[1]?.resolve()',
      supplied: 'prepare(), ...tail',
      expected: true,
    },
    {
      setup: 'const tail = [{ resolve }];',
      signature: '...args: unknown[]',
      invoked: 'args[0]?.resolve()',
      supplied: 'prepare(), ...tail',
      expected: false,
    },
    {
      setup: 'const tail = []; external(tail);',
      signature: '...args: unknown[]',
      invoked: 'args[0]?.resolve()',
      supplied: '{ resolve }, ...tail',
      expected: true,
    },
    {
      setup: 'const tail = [{ resolve }]; external(tail);',
      signature: '...args: unknown[]',
      invoked: 'args[0]?.resolve()',
      supplied: '{ resolve: unrelated }, ...tail',
      expected: false,
    },
    {
      setup: 'const tail = []; external(tail);',
      signature: '...args: unknown[]',
      invoked: 'args[1]?.resolve()',
      supplied: '{ resolve: unrelated }, ...tail, { resolve }',
      expected: true,
    },
    {
      setup: 'const tail = [{ resolve: unrelated }, { resolve }]; tail.shift();',
      signature: '...args: unknown[]',
      invoked: 'args[0]?.resolve()',
      supplied: '...tail',
      expected: true,
    },
    {
      setup: 'const tail = [{ resolve: unrelated }]; tail[0] = { resolve };',
      signature: '...args: unknown[]',
      invoked: 'args[0]?.resolve()',
      supplied: '...tail',
      expected: true,
    },
    {
      setup: 'const tail = []; external(tail);',
      signature: 'ignored: unknown, ...args: unknown[]',
      invoked: 'args[0]?.resolve()',
      supplied: '{ resolve }, { resolve: unrelated }, ...tail',
      expected: false,
    },
    {
      setup: 'const tail = []; external(tail);',
      signature: 'ignored: unknown, ...args: unknown[]',
      invoked: 'args[0]?.resolve()',
      supplied: '{ resolve: unrelated }, { resolve }, ...tail',
      expected: true,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[0]?.resolve()',
      supplied: '...more, ...[{ resolve: unrelated }], { resolve }',
      expected: false,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[1]?.resolve()',
      supplied: '...more, ...[{ resolve: unrelated }], { resolve }',
      expected: true,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[0]?.resolve()',
      supplied: '...more, ...[...[{ resolve: unrelated }], { resolve }]',
      expected: false,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[1]?.resolve()',
      supplied: '...more, ...[...[{ resolve: unrelated }], { resolve }]',
      expected: true,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[1]?.resolve()',
      supplied: '...more, ...[, ,], { resolve }',
      expected: false,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[0]?.resolve()',
      supplied: '...more, ...[], { resolve }',
      expected: true,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[0].resolve()',
      supplied: '{ resolve }, ...more',
      expected: true,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[1].resolve()',
      supplied: '...more, { resolve }',
      expected: true,
    },
    {
      signature: 'ignored: unknown, ...args: Array<{ resolve: () => void }>',
      invoked: 'args[0]?.resolve()',
      supplied: '...more, { resolve }',
      expected: true,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[0]?.resolve()',
      supplied: '{ resolve: unrelated }, ...more, { resolve }',
      expected: false,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[0]?.resolve()',
      supplied: '...more, { resolve: unrelated }, { resolve }',
      expected: false,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[1]?.resolve()',
      supplied: '...[{ resolve: unrelated }], ...more, { resolve: unrelated }, { resolve }',
      expected: false,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: "args['01']?.resolve()",
      supplied: '...more, { resolve }',
      expected: false,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[0].resolve()',
      supplied: '{ resolve }',
      expected: true,
    },
    {
      signature: 'input: { child: { resolve: () => void } }',
      invoked: 'input.child.resolve()',
      supplied: '(holder = { child: { resolve } })',
      expected: true,
    },
    {
      signature: '...args: Array<{ resolve: () => void }>',
      invoked: 'args[1]?.resolve()',
      supplied: '{ resolve }, { resolve: unrelated }',
      expected: false,
    },
  ])(
    'selects the original resolver in $invoked from $supplied',
    ({ setup = '', signature, invoked, supplied, expected }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'events.ts',
        `function run(${signature}) { return ${invoked}; }\n${setup}\nrun(${supplied});`,
      );
      const [fn] = parsed.sourceFile.statements;
      const execution = parsed.sourceFile.statements.at(-1);
      assert(fn !== undefined && isFunctionDeclaration(fn), 'Expected the source helper.');
      assert(
        execution !== undefined &&
          isExpressionStatement(execution) &&
          isCallExpression(execution.expression),
        'Expected the helper invocation.',
      );
      const [formal] = fn.parameters;
      assert(formal !== undefined, 'Expected the helper parameter.');
      const [returned] = answersOf(fn);
      assert(
        returned !== undefined && isCallExpression(returned),
        'Expected the helper callback invocation.',
      );
      const suppliedCall = execution.expression;
      const rest: RestInputs = new Map();
      addRestInputs(rest, suppliedCall, fn, suppliedCall.arguments);
      const inputs = new Map([[formal, new Set(suppliedCall.arguments)]]);

      expect(
        resolverContainerReference(
          returned.expression,
          inputs,
          rest,
          (value) => isIdentifier(value) && value.text === 'resolve',
        ),
      ).toBe(expected);
    },
  );

  it.each([
    {
      role: 'whole source',
      assignment: 'source = { get label() { return written; } };',
      member: 'this.label',
    },
    {
      role: 'destructured source',
      assignment:
        'const data = { source: { get label() { return written; } }, other: { get label() { return otherWritten; } } }; ({ source } = data);',
      member: 'this[key]',
    },
  ])('finds an own getter from a reassigned $role', ({ assignment, member }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'events.ts',
      [
        'let source = { label: "ordinary" };',
        assignment,
        `const owner = { ...source, read(key: 'label') { return ${member}; } };`,
      ].join('\n'),
    );
    const declaration = parsed.sourceFile.statements.at(-1);
    assert(declaration !== undefined && isVariableStatement(declaration));
    const owner = declaration.declarationList.declarations[0]?.initializer;
    assert(owner !== undefined && isObjectLiteralExpression(owner));
    const read = owner.properties.find((each) => isMethodDeclaration(each));
    assert(read !== undefined);
    const [answer] = answersOf(read);
    assert(answer !== undefined);

    const inputs = objectThisInputs(owner, answer).map((each) => each.getText());

    expect(inputs).toContain('written');
    expect(inputs).not.toContain('otherWritten');
  });

  it.each([
    ['build() { BODY }', true],
    ['build: function () { BODY }', true],
    ['build: (function named() { BODY }) as Function', true],
    ['build: function () { return (() => { BODY })(); }', true],
    ['build: () => { BODY }', false],
    ['build() { return (function () { BODY })(); }', false],
    ['build() { class Nested { run() { BODY } } return new Nested().run(); }', false],
  ] as const)('resolves a nested object field initializer in %s', (member, fromOuter) => {
    using api = openTypeScript();
    const body =
      'const inner = { external: fromInner, child: this.external, read() { return this.child; } }; return inner;';
    using parsed = parseModule(
      api,
      'events.ts',
      `const outer = { external: fromOuter, ${member.replace('BODY', () => body)} }; outer.build();`,
    );
    function innerLiteral(node: Node): ObjectLiteralExpression | undefined {
      if (
        isObjectLiteralExpression(node) &&
        node.properties.some(
          (property) => isMethodDeclaration(property) && property.name.getText() === 'read',
        )
      )
        return node;
      return node.forEachChild(innerLiteral);
    }
    const inner = innerLiteral(parsed.sourceFile);
    assert(inner !== undefined);
    const read = inner.properties.find((property) => isMethodDeclaration(property));
    assert(read !== undefined);
    const [answer] = answersOf(read);
    assert(answer !== undefined);

    const inputs = objectThisInputs(inner, answer).map((each) => each.getText());

    expect(inputs.includes('fromOuter')).toBe(fromOuter);
    expect(inputs).not.toContain('fromInner');
  });

  it.each([
    {
      kind: 'data field initialized from the enclosing receiver',
      source:
        'const owner = { external: written, child: this.external, read() { return this.child; } };',
      selected: ['this.external'],
    },
    {
      kind: 'getter reading a data field initialized from the enclosing receiver',
      source:
        'const owner = { external: written, target: this.external, get child() { return this.target; }, read() { return this.child; } };',
      selected: ['this.target', 'this.external'],
    },
    {
      kind: 'own getter',
      source:
        'const owner = { target: { value: written, sibling: unused }, get child() { return this.target; }, read() { return this.child.value; } };',
      selected: ['written'],
    },
    {
      kind: 'spread getter',
      source:
        'const source = { target: { value: written }, get child() { return this.target; } }; const owner = { ...source, target: { value: unused }, read() { return this.child.value; } };',
      selected: ['written'],
    },
    {
      kind: 'two distinct paths through the same getter',
      source:
        'const owner = { values: { a: { value: first }, b: { value: second } }, get table() { return this.values; }, get child() { if (flag) return this.table.a; return this.table.b; }, read() { return this.child.value; } };',
      selected: ['first', 'second'],
    },
    {
      kind: 'five independent getter branches',
      source:
        'const owner = { values: { a: { value: first }, b: { value: second }, c: { value: third }, d: { value: fourth }, e: { value: fifth } }, get table() { return this.values; }, get child() { if (flagA) return this.table.a; if (flagB) return this.table.b; if (flagC) return this.table.c; if (flagD) return this.table.d; return this.table.e; }, read() { return this.child.value; } };',
      selected: ['first', 'second', 'third', 'fourth', 'fifth'],
    },
    {
      kind: 'getter that consumes each part of its path',
      source:
        'const owner = { target: written, get self() { return this; }, read() { return this.self.self.self.self.self.target; } };',
      selected: ['written'],
    },
    {
      kind: 'recursive getter path',
      source:
        'const owner = { get child() { return this.child.next; }, read() { return this.child.value; } };',
      selected: [],
    },
  ])('keeps the selected suffix for a $kind', ({ source, selected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'events.ts', source);
    const declaration = parsed.sourceFile.statements.at(-1);
    assert(declaration !== undefined && isVariableStatement(declaration));
    const owner = declaration.declarationList.declarations[0]?.initializer;
    assert(owner !== undefined && isObjectLiteralExpression(owner));
    const read = owner.properties.find((each) => isMethodDeclaration(each));
    assert(read !== undefined);
    const [answer] = answersOf(read);
    assert(answer !== undefined);

    const inputs = objectThisInputs(owner, answer).map((each) => each.getText());

    expect(new Set(inputs)).toStrictEqual(new Set(selected));
  });
});
