import {
  type CallExpression,
  type ClassDeclaration,
  isCallExpression,
  isClassDeclaration,
  type Node,
  type SourceFile,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { receiverMethods, writesThis } from '../src/compiler/held-methods.ts';
import { methodWritePaths } from '../src/compiler/method-write-paths.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { writtenBy } from '../src/compiler/written.ts';

const LIMITS = { depth: 20, visits: 1024 } as const;

/** A quiet shared suffix is reached by every pair of preceding methods. */
function diamond(): string {
  const methods: string[] = [];
  for (let index = 0; index < LIMITS.depth; index += 1) {
    methods.push(
      `step${String(index)}() { this.step${String(index + 1)}(); this.step${String(index + 2)}(); }`,
    );
  }
  methods.push(`step${String(LIMITS.depth)}() {}`, `step${String(LIMITS.depth + 1)}() {}`);
  return `class Holder { ${methods.join('\n')} }`;
}

function receiverIn(source: SourceFile): ClassDeclaration {
  const found = source.statements.find((node) => isClassDeclaration(node));
  if (found === undefined || !isClassDeclaration(found)) throw new Error('Missing receiver class');
  return found;
}

function callIn(source: Node): CallExpression {
  let found: CallExpression | undefined;
  const visit = (node: Node): void => {
    if (isCallExpression(node) && node.expression.getText() === 'holder.entry') found = node;
    node.forEachChild(visit);
  };
  visit(source);
  if (found === undefined) throw new Error('Missing receiver invocation');
  return found;
}

function paths(source: string): readonly {
  readonly path: readonly (string | undefined)[];
  readonly receiver: string | undefined;
}[] {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'method-contexts.ts',
    `${source}\nconst holder = new Holder(); holder.entry();`,
  );
  return methodWritePaths(
    receiverMethods(receiverIn(parsed.sourceFile), false),
    'entry',
    callIn(parsed.sourceFile),
  ).map((each) => ({ path: each.path, receiver: each.receiver?.getText() }));
}

describe('source method graph walks', () => {
  it.each([false, true])('visits a quiet shared suffix once with collection %s', (collect) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'quiet-method-graph.ts', diamond());
    let visits = 0;
    const writes: Node[] = [];
    const changed = writesThis(
      receiverMethods(receiverIn(parsed.sourceFile), false),
      'step0',
      (node) => {
        visits += 1;
        if (visits > LIMITS.visits)
          throw new Error('Shared method suffix exceeded the finite visit budget');
        return writtenBy(node);
      },
      {
        seen: new Set(),
        call: undefined,
        ...(collect && {
          onWrite: (target: Node) => {
            writes.push(target);
          },
        }),
      },
    );

    expect(changed).toBe(false);
    expect(writes).toStrictEqual([]);
    expect(visits).toBeLessThanOrEqual(LIMITS.visits);
  });

  it('retains both selected receiver paths through the same borrowed body', () => {
    expect(
      paths(`class Holder {
      entry() { this.save.call(this.left); this.save.call(this.right); }
      save() { this.viewer = 'private'; }
    }`),
    ).toStrictEqual(
      expect.arrayContaining([
        { path: ['left'], receiver: undefined },
        { path: ['right'], receiver: undefined },
      ]),
    );
  });

  it('retains distinct explicit receivers through the same borrowed body', () => {
    expect(
      paths(`class Holder {
      entry() { this.save.call(left); this.save.call(right); }
      save() { this.viewer = 'private'; }
    }`),
    ).toStrictEqual(
      expect.arrayContaining([
        { path: [], receiver: 'left' },
        { path: [], receiver: 'right' },
      ]),
    );
  });

  it('runs a later consumed generator after an earlier discarded acquisition', () => {
    expect(
      paths(`class Holder {
      entry() { this.save(); for (const value of this.save()) void value; }
      *save() { this.viewer = 'private'; yield 1; }
    }`),
    ).toContainEqual({ path: [], receiver: undefined });
  });

  it('keeps a discarded generator quiet', () => {
    expect(
      paths(`class Holder {
      entry() { this.save(); }
      *save() { this.viewer = 'private'; yield 1; }
    }`),
    ).toStrictEqual([]);
  });

  it('retains a writer behind a cycle shared by quiet branches', () => {
    expect(
      paths(`class Holder {
      entry() { this.left(); this.right(); }
      left() { this.right(); }
      right() { this.left(); this.viewer = 'private'; }
    }`),
    ).toContainEqual({ path: [], receiver: undefined });
  });
});
