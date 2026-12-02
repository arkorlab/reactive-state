import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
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
    'selects the original resolver from $supplied',
    ({ signature, invoked, supplied, expected }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'events.ts',
        `function run(${signature}) { return ${invoked}; }\nrun(${supplied});`,
      );
      const [fn, execution] = parsed.sourceFile.statements;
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

  it('finds an own getter from a spread source assigned before the spread', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'events.ts',
      [
        'let source = { label: "ordinary" };',
        'source = { get label() { return written; } };',
        'const owner = { ...source, read() { return this.label; } };',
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

    expect(objectThisInputs(owner, answer).map((each) => each.getText())).toContain('written');
  });
});
