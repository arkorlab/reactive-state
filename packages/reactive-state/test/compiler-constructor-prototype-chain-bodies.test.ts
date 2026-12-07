import { isClassDeclaration } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { madeMethods } from '../src/compiler/held-methods.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const depth = 12;

/** A chain of derived classes, each constructor of which gives its receiver a prototype. */
function chain(layer: (index: number) => string): string {
  const classes = ['class C0 { constructor() { return { read() { return 1; } }; } }'];
  for (let index = 1; index <= depth; index++) {
    classes.push(
      `class C${index} extends C${index - 1} { constructor() { super(); ${layer(index)} Object.setPrototypeOf(this, new.target.prototype); } }`,
    );
  }
  return classes.join('\n');
}

/** How many bodies the methods of an instance of the last class hold for `read`. */
function bodiesOfRead(source: string): number {
  using api = openTypeScript();
  using module = parseModule(api, 'chain.ts', source);
  const last = module.sourceFile.statements.findLast(isClassDeclaration);
  if (last === undefined) throw new Error('The source declares no class.');
  const bodies = madeMethods(last).get('read');
  if (bodies === undefined) return 0;
  return 'kind' in bodies ? 1 : bodies.length;
}

/** Alternatives that share a body list it once, so a chain of constructors grows the list by what each adds. */
describe('the method bodies of a chain of constructors that give their receiver a prototype', () => {
  it('holds one body, not a copy for each constructor, when the constructors add none', () => {
    expect(bodiesOfRead(chain(() => ''))).toBe(1);
  });

  it('holds one body for each constructor that installs one, and the one the replacement owns', () => {
    expect(bodiesOfRead(chain((index) => `this.read = () => ${index};`))).toBe(depth + 1);
  });
});
