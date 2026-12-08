import { type Node, isNewExpression } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { erroredOf } from '../src/compiler/error-answers.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { ITSELF, under } from '../src/compiler/write-paths.ts';

/** What `erroredOf` reads of the arguments of `construction`, as each argument's text and the keys it is read at. */
function readCause(construction: string): readonly string[] | undefined {
  using api = openTypeScript();
  using parsed = parseModule(api, 'error.ts', `${construction};`);
  const [statement] = parsed.sourceFile.statements;
  assert(statement !== undefined && 'expression' in statement);
  const made = statement.expression as Node;
  assert(isNewExpression(made));
  return erroredOf(
    made.expression.getText(parsed.sourceFile),
    made.arguments ?? [],
    under('cause', ITSELF),
    (node, path) => {
      return [
        `${node.getText(parsed.sourceFile)} @ ${path.keys.join('.')}${path.below ? '+' : ''}`,
      ];
    },
  );
}

describe('what an error holds of arguments after a spread', () => {
  it.each([
    {
      source: 'new Error(...prefix, { cause: box })',
      read: ['prefix @ +', '{ cause: box } @ cause'],
    },
    {
      source: 'new Error(message, ...prefix, { cause: box })',
      read: ['prefix @ +', '{ cause: box } @ cause'],
    },
    {
      source: 'new Error(...first, ...second, { cause: box })',
      read: ['first @ +', 'second @ +', '{ cause: box } @ cause'],
    },
    {
      source: 'new Error(...prefix, one, { cause: box })',
      read: ['prefix @ +', 'one @ cause', '{ cause: box } @ cause'],
    },
  ])('reads each argument that may stand at the options in $source', ({ source, read }) => {
    expect(readCause(source)).toStrictEqual(read);
  });

  it.each([
    {
      source: 'new Error(...prefix, one, two, { cause: box })',
      read: ['prefix @ +', 'one @ cause', 'two @ cause'],
    },
    { source: 'new Error(message, { cause: box })', read: ['{ cause: box } @ cause'] },
    { source: 'new Error(message, { cause: box }, ...rest)', read: ['{ cause: box } @ cause'] },
    { source: 'new Error(...prefix)', read: ['prefix @ +'] },
  ])('keeps what cannot stand there out in $source', ({ source, read }) => {
    expect(readCause(source)).toStrictEqual(read);
  });
});
