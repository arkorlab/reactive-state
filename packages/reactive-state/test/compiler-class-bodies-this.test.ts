import { type Expression, type Node, isCallExpression, isClassDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { bodiesOfClasses } from '../src/compiler/class-bodies.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** The bodies of the class methods a `this.put(…)` call written inside `inside` may run. */
function bodiesOfThisPut(inside: string): number {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'bodies.ts',
    `class Store { put(value) { value.touched = true; } run(value) { ${inside} } }`,
  );
  const [store] = parsed.sourceFile.statements;
  assert(store !== undefined && isClassDeclaration(store));
  const calls: Expression[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node) && node.getText(parsed.sourceFile).startsWith('this.put')) {
      calls.push(node.expression);
    }
    node.forEachChild(visit);
  };
  visit(store);
  const [callee] = calls;
  assert(callee !== undefined);
  return bodiesOfClasses(callee, { classesOf: () => [], subclassesOf: () => [] }).length;
}

describe('the class a this in a class body reads', () => {
  it.each([
    'this.put(value);',
    'const call = () => this.put(value); call();',
    'const holder = { call: () => this.put(value) }; holder.call();',
  ])('is the class around it, past an arrow: %s', (inside) => {
    expect(bodiesOfThisPut(inside)).toBe(1);
  });

  it.each([
    'const holder = { call() { this.put(value); } }; holder.call();',
    'const holder = { get call() { return this.put(value); } }; holder.call;',
    'const holder = { set call(next) { this.put(next); } }; holder.call = value;',
    'const holder = { call() { return () => this.put(value); } }; holder.call()();',
    'const holder = { call(next = this.put(value)) {} }; holder.call();',
  ])('is not the class around a method or accessor of an object: %s', (inside) => {
    expect(bodiesOfThisPut(inside)).toBe(0);
  });

  it.each([
    'const holder = { [this.put(value)]() {} };',
    'const holder = { get [this.put(value)]() { return 1; } };',
    'const holder = { set [this.put(value)](next) {} };',
  ])('is the class around the computed name of a method or accessor of an object: %s', (inside) => {
    expect(bodiesOfThisPut(inside)).toBe(1);
  });
});
