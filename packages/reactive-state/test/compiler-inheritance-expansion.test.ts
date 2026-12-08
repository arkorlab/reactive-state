import {
  isClassDeclaration,
  isMethodDeclaration,
  type ClassLikeDeclaration,
  type Node,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { methodsWithBases } from '../src/compiler/cross-inheritance.ts';
import { type HeldMethods, receiverMethods } from '../src/compiler/held-methods.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const LIMITS = { reads: 256, deep: 30, shallow: 6 } as const;

/** Each default base masks the leaf; only the full alternative chain exposes its method. */
function chain(depth: number, conditional: boolean, override = false): string {
  const lines = ["class Leaf { static remember() { return 'sensitive'; } }"];
  let previous = 'Leaf';
  for (let index = 0; index < depth; index += 1) {
    const suffix = String(index);
    const left = `Left${suffix}`;
    const right = `Right${suffix}`;
    const base = `Base${suffix}`;
    const parent = conditional ? `flag ? ${left} : ${right}` : left;
    lines.push(
      `class ${left} extends ${previous} {}`,
      `class ${right} extends ${previous} { static remember() { return 'quiet'; } }`,
      `const ${base} = ${parent};`,
    );
    previous = base;
  }
  lines.push(
    `class Root extends ${previous} { ${override ? "static remember() { return 'own'; }" : ''} }`,
  );
  return lines.join('\n');
}

function named(source: Node, name: string): ClassLikeDeclaration {
  const classes: ClassLikeDeclaration[] = [];
  source.forEachChild((node) => {
    if (isClassDeclaration(node) && node.name?.text === name) classes.push(node);
  });
  const found = classes[0];
  if (found === undefined) throw new Error(`Missing class ${name}`);
  return found;
}

function method(declared: ClassLikeDeclaration): Node {
  const found = declared.members.find((member) => isMethodDeclaration(member));
  if (found === undefined) throw new Error('Missing method');
  return found;
}

function bodies(candidates: readonly HeldMethods[]): readonly Node[] {
  return candidates.flatMap((candidate) => {
    const value = candidate.get('remember');
    if (value === undefined) return [];
    return 'kind' in value ? [value] : value;
  });
}

function read(
  root: ClassLikeDeclaration,
  statics = true,
): {
  readonly candidates: readonly HeldMethods[];
  readonly reads: number;
} {
  let reads = 0;
  const candidates = methodsWithBases(
    (base) => {
      reads += 1;
      if (reads > LIMITS.reads)
        throw new Error('Inheritance combinations exceeded the finite test budget');
      return [receiverMethods(root, statics, base)];
    },
    () => [],
  );
  return { candidates, reads };
}

describe('conditional inheritance candidate expansion', () => {
  it('finishes a deep source graph and retains a leaf hidden behind every default choice', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'conditional-inheritance.ts', chain(LIMITS.deep, true));
    const root = named(parsed.sourceFile, 'Root');
    const leaf = method(named(parsed.sourceFile, 'Leaf'));
    const result = read(root);

    expect(result.reads).toBeLessThanOrEqual(LIMITS.reads);
    expect(bodies(result.candidates)).toContain(leaf);
  });

  it('retains an own instance method masked only by one possible base field', () => {
    using api = openTypeScript();
    const leafSource = [
      'class QuietParent { remember = undefined; }',
      'class OpenParent {}',
      'let Parent = QuietParent; Parent = OpenParent;',
      "class Leaf extends Parent { remember() { return 'sensitive'; } }",
    ].join('\n');
    const source = chain(LIMITS.deep, true)
      .replace("class Leaf { static remember() { return 'sensitive'; } }", () => leafSource)
      .replaceAll("static remember() { return 'quiet'; }", 'remember = undefined;');
    using parsed = parseModule(api, 'instance-inheritance.ts', source);
    const leaf = method(named(parsed.sourceFile, 'Leaf'));
    const result = read(named(parsed.sourceFile, 'Root'), false);

    expect(bodies(result.candidates)).toContain(leaf);
  });

  it('retains the initial receiver own method behind conditional base fields', () => {
    using api = openTypeScript();
    const source = chain(LIMITS.deep, true, true)
      .replace("static remember() { return 'own'; }", "remember() { return 'sensitive'; }")
      .replaceAll("static remember() { return 'quiet'; }", 'remember = undefined;');
    using parsed = parseModule(api, 'root-inheritance.ts', source);
    const root = named(parsed.sourceFile, 'Root');
    const result = read(root, false);

    expect(bodies(result.candidates)).toContain(method(root));
  });

  it('retains precise own overrides while the ordinary candidate set is small', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'quiet-inheritance.ts', chain(LIMITS.shallow, true, true));
    const root = named(parsed.sourceFile, 'Root');
    const result = read(root);

    expect(result.reads).toBeLessThanOrEqual(LIMITS.reads);
    expect(new Set(bodies(result.candidates))).toStrictEqual(new Set([method(root)]));
  });

  it('reads a deep single inheritance chain once without unrelated class alternatives', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'concrete-inheritance.ts', chain(LIMITS.deep, false));
    const result = read(named(parsed.sourceFile, 'Root'));

    expect(result.reads).toBe(1);

    const leaf = method(named(parsed.sourceFile, 'Leaf'));

    expect(new Set(bodies(result.candidates))).toStrictEqual(new Set([leaf]));
  });
});
