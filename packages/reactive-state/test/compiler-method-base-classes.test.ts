import { isClassDeclaration, isIdentifier, type ClassDeclaration } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { lineOf } from '../src/compiler/write-handed-classes.ts';
import type { Callees } from '../src/compiler/write-handed-formals.ts';

function bases(source: string, rootName: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'classes.ts', source);
  const classes = new Map<string, ClassDeclaration>();
  for (const node of parsed.sourceFile.statements) {
    if (isClassDeclaration(node) && node.name !== undefined) classes.set(node.name.text, node);
  }
  const root = classes.get(rootName);
  if (root === undefined) throw new Error(rootName);
  const classesOf: Callees['classesOf'] = (expression) => {
    const target = isIdentifier(expression) ? classes.get(expression.text) : undefined;
    return target === undefined ? [] : [target];
  };
  return lineOf(root, { classesOf }).map((node) => node.name?.text ?? '');
}

describe('the classes that declare inherited instance methods', () => {
  it('follows a chain past eight declarations', () => {
    const parents = Array.from({ length: 12 }, (_, i) => `Level${String(i)}`);
    const chain = parents.slice(1).map((name, i) => `class ${name} extends ${parents[i]} {}`);
    const code = ['class Level0 { label() {} }', ...chain].join('\n');

    expect(bases(code, 'Level11')).toStrictEqual(parents.toReversed());
  });

  it('visits each class once in a circular declaration', () => {
    expect(
      bases('class First extends Second {} class Second extends First {}', 'First'),
    ).toStrictEqual(['First', 'Second']);
  });
});
