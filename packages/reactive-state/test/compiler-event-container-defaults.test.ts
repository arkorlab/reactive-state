import {
  type Expression,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  type ParameterDeclaration,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import {
  addRestInputs,
  type RestInputs,
  resolverContainerReference,
} from '../src/compiler/event-resolver-containers.ts';
import { answersOf } from '../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * A formal's written default is a candidate for what it holds when a reached call supplies no
 * argument, or one that is `undefined`. The inputs of a call hold only the arguments it wrote, so
 * `function run(input = { resolve }) { input.resolve(); } run();` has no actual for `input`, and its
 * default is the container that holds the original resolver. The default is read beside the
 * supplied arguments, never instead of them: an explicit argument that is a container of the
 * resolver is still found, and a default that holds nothing of it adds nothing.
 */
describe('resolver containers written as parameter defaults', () => {
  it.each([
    {
      signature: 'input: { resolve: () => void } = { resolve }',
      invoked: 'input.resolve()',
      supplied: '',
      expected: true,
    },
    {
      signature: 'input: { resolve: () => void } = { resolve: unrelated }',
      invoked: 'input.resolve()',
      supplied: '',
      expected: false,
    },
    {
      signature: 'input: { resolve: () => void } = { resolve: unrelated }',
      invoked: 'input.resolve()',
      supplied: '{ resolve }',
      expected: true,
    },
    {
      signature: 'input: { resolve: () => void } = { resolve }',
      invoked: 'input.resolve()',
      supplied: 'undefined',
      expected: true,
    },
    {
      signature: 'input: { resolve: () => void } = { resolve: unrelated }',
      invoked: 'input.resolve()',
      supplied: '{ resolve: unrelated }',
      expected: false,
    },
    {
      signature: 'done: () => void = resolve',
      invoked: 'done()',
      supplied: '',
      expected: true,
    },
    {
      signature: 'done: () => void = unrelated',
      invoked: 'done()',
      supplied: '',
      expected: false,
    },
    {
      signature: '{ resolve: settle }: { resolve: () => void } = { resolve }',
      invoked: 'settle()',
      supplied: '',
      expected: true,
    },
    {
      signature: '{ resolve: settle }: { resolve: () => void } = { resolve: unrelated }',
      invoked: 'settle()',
      supplied: '',
      expected: false,
    },
    {
      signature: 'input: { child: { resolve: () => void } } = { child: { resolve } }',
      invoked: 'input.child.resolve()',
      supplied: '',
      expected: true,
    },
    {
      signature: 'input: { child: { resolve: () => void } } = { child: { resolve } }',
      invoked: 'input.other.resolve()',
      supplied: '',
      expected: false,
    },
    {
      signature: 'first: { resolve: () => void } = { resolve }, second = first',
      invoked: 'second.resolve()',
      supplied: '',
      expected: true,
    },
    {
      signature: 'first: { resolve: () => void } = second, second = first',
      invoked: 'first.resolve()',
      supplied: '',
      expected: false,
    },
  ])(
    'selects the original resolver in $invoked for ($signature) called with ($supplied)',
    ({ signature, invoked, supplied, expected }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'events.ts',
        `function run(${signature}) { return ${invoked}; }\nrun(${supplied});`,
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
      const [returned] = answersOf(fn);
      assert(
        returned !== undefined && isCallExpression(returned),
        'Expected the helper callback invocation.',
      );
      const suppliedCall = execution.expression;
      const rest: RestInputs = new Map();
      addRestInputs(rest, suppliedCall, fn, suppliedCall.arguments);
      // The inputs of a reached call hold the arguments it wrote, none for an omitted one.
      const inputs = new Map<ParameterDeclaration, Set<Expression>>();
      for (const [index, formal] of fn.parameters.entries()) {
        inputs.set(formal, new Set(suppliedCall.arguments.slice(index, index + 1)));
      }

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
});
