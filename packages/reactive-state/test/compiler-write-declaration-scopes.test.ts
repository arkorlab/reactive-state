import {
  isCallExpression,
  isIdentifier,
  isVariableDeclaration,
  type Identifier,
  type Node,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import {
  assignedTo,
  declaringOf,
  visibleDeclarationAt,
} from '../src/compiler/write-declarations.ts';

/** Each inspect call marks a read without changing the declarations under test. */
function inspected(root: Node): Identifier[] {
  const reads: Identifier[] = [];
  const visit = (node: Node): void => {
    if (
      isCallExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === 'inspect'
    ) {
      const argument = node.arguments[0];
      assert(argument !== undefined && isIdentifier(argument));
      reads.push(argument);
    }
    node.forEachChild(visit);
  };
  root.forEachChild(visit);
  return reads;
}

describe('write declaration scopes', () => {
  it.each([
    { code: 'var current of rows', writes: ['rows', 'replacement'] },
    { code: 'var current in rows', writes: ['rows', 'replacement'] },
    { code: 'let current of rows', writes: [] },
    { code: 'let current in rows', writes: [] },
  ])('resolves assignments to the original binding for $code', ({ code, writes }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'loop.ts',
      `var current = initial; for (${code}) { current = replacement; inspect(current); } inspect(current);`,
    );
    const [inside, after] = inspected(parsed.sourceFile);
    assert(inside !== undefined && after !== undefined);
    const outer = declaringOf(after)?.variable;
    assert(outer !== undefined && isVariableDeclaration(outer));

    expect(assignedTo(outer).map(({ value }) => value.getText())).toStrictEqual(writes);
    expect(declaringOf(inside)?.variable).toBe(writes.length > 0 ? outer : undefined);
    expect(visibleDeclarationAt(inside, 'current')?.variable).toBe(
      writes.length > 0 ? outer : undefined,
    );
  });

  it.each([
    'var current; current = replacement; inspect(current);',
    'for (var current = start; keep; advance()) { current = replacement; inspect(current); }',
    'for (var current of items) { current = replacement; inspect(current); }',
  ])('keeps a catch parameter ahead of its body var in %s', (body) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'catch.ts',
      `var current = original; try { work(); } catch (current) { ${body} } inspect(current);`,
    );
    const [inside, after] = inspected(parsed.sourceFile);
    assert(inside !== undefined && after !== undefined);
    const outer = declaringOf(after)?.variable;
    assert(outer !== undefined && isVariableDeclaration(outer));

    expect(declaringOf(inside)).toBeUndefined();
    expect(visibleDeclarationAt(inside, 'current')).toBeUndefined();
    expect(assignedTo(outer).map(({ value }) => value.getText())).not.toContain('replacement');
  });

  it('chooses the body var before a function expression self-name only inside its body', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'self.ts',
      'const load = function local(arg = inspect(local)) { if (ready) { var local = replacement; } inspect(local); };',
    );
    const [before, inside] = inspected(parsed.sourceFile);
    assert(before !== undefined && inside !== undefined);
    const variable = declaringOf(inside)?.variable;

    expect(variable?.initializer?.getText()).toBe('replacement');
    expect(visibleDeclarationAt(inside, 'local')?.variable).toBe(variable);
    expect(declaringOf(before)?.own?.getText()).toContain('function local');
    expect(visibleDeclarationAt(before, 'local')?.own).toBe(declaringOf(before)?.own);
  });
});
