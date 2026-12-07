import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { type ConstructorDeclaration, isConstructorDeclaration, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { unfollowedReads } from '../src/compiler/constructor-formal-reads.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * `unfollowedReads` reads each local name of a constructor once. A chain of locals that each read
 * the one before twice (`const b = [a, a]; const c = [b, b]; …`) has 2^n paths to its first name,
 * and a read that reaches no formal at the end of them made the reader walk every path (thirty
 * levels of a chain that grows linearly did not finish). A name reached again is not read again:
 * a chain is read in time linear in its length and a cycle of locals is cut short, while a formal
 * a value reads through the chain, or through a name of a pattern beside one that reads none
 * (`const { a, b = p } = …`), is still found. The chain rows run in a process of their own,
 * killed after a few seconds. The process starts in the package's own directory, where
 * `typescript/ast` is the package's TypeScript, whichever directory the tests are run from.
 */
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const READS = fileURLToPath(
  new URL('../src/compiler/constructor-formal-reads.ts', import.meta.url),
);
const TYPESCRIPT = fileURLToPath(new URL('../src/compiler/typescript.ts', import.meta.url));
const SECONDS = 8000;
const ROW_SECONDS = 30_000;
const LEVELS = 40;

const SCRIPT = [
  "import { isConstructorDeclaration } from 'typescript/ast';",
  `const { unfollowedReads } = await import(${JSON.stringify(READS)});`,
  `const { openTypeScript, parseModule } = await import(${JSON.stringify(TYPESCRIPT)});`,
  'const api = openTypeScript();',
  "const parsed = parseModule(api, 'chain.ts', process.argv[1]);",
  'let found;',
  'const visit = (node) => {',
  '  if (found === undefined && isConstructorDeclaration(node)) found = node;',
  '  node.forEachChild(visit);',
  '};',
  'visit(parsed.sourceFile);',
  'console.log(JSON.stringify({ unfollowed: unfollowedReads(found) }));',
  'process.exit(0);',
].join('\n');

/** The locals `a0 … a<LEVELS>`, each but the first a pair of the one before. */
function chain(first: string): string {
  const locals = [`const a0 = ${first};`];
  for (let level = 1; level <= LEVELS; level += 1)
    locals.push(`const a${level} = [a${level - 1}, a${level - 1}];`);
  return locals.join(' ');
}

function run(body: string): { readonly unfollowed: boolean | undefined; readonly ended: boolean } {
  const text = `class C { constructor(p: any) { ${body} } }`;
  const ran = spawnSync(process.execPath, ['--input-type=module', '--eval', SCRIPT, text], {
    cwd: PACKAGE,
    encoding: 'utf8',
    killSignal: 'SIGKILL',
    timeout: SECONDS,
  });
  if (ran.status !== 0) return { unfollowed: undefined, ended: false };
  const answer = JSON.parse(ran.stdout) as { readonly unfollowed: boolean };
  return { unfollowed: answer.unfollowed, ended: true };
}

describe('the reads of what a constructor is handed, through chains of local names', () => {
  it(
    'reads a chain of shared locals that reach no formal in time linear in its length',
    () => {
      const result = run(`${chain('0')} this.value = a${LEVELS};`);

      expect(result).toStrictEqual({ unfollowed: false, ended: true });
    },
    ROW_SECONDS,
  );

  it(
    'finds a formal beside a chain of shared locals that reach none',
    () => {
      const result = run(`${chain('0')} const kept = [p, a${LEVELS}]; remember(kept);`);

      expect(result).toStrictEqual({ unfollowed: true, ended: true });
    },
    ROW_SECONDS,
  );

  it(
    'finds a formal at the start of a chain of shared locals',
    () => {
      const result = run(`${chain('p')} remember(a${LEVELS});`);

      expect(result).toStrictEqual({ unfollowed: true, ended: true });
    },
    ROW_SECONDS,
  );

  it(
    'follows a formal through a chain of shared locals into a field',
    () => {
      const result = run(`${chain('p')} this.value = a${LEVELS};`);

      expect(result).toStrictEqual({ unfollowed: false, ended: true });
    },
    ROW_SECONDS,
  );
});

describe('the reads of what a constructor is handed, through names read more than once', () => {
  it.each([
    {
      id: 'a-pattern-name-with-a-formal-default-read-after-one-without',
      body: 'const { a, b = p } = {} as any; remember(a); remember(b);',
      unfollowed: true,
    },
    {
      id: 'a-pattern-name-with-a-formal-default-read-before-one-without',
      body: 'const { a, b = p } = {} as any; remember(b); remember(a);',
      unfollowed: true,
    },
    {
      id: 'a-pattern-name-with-a-formal-default-read-through-another-declaration',
      body: 'const { a, b = p } = {} as any; const { c } = { c: b }; remember(c);',
      unfollowed: true,
    },
    {
      id: 'a-formal-a-field-holds-before-a-loose-read-of-the-same-local',
      body: 'const q = p; remember(q); this.value = q;',
      unfollowed: true,
    },
    {
      id: 'the-names-of-a-pattern-that-read-no-formal',
      body: 'const { a, b = 1 } = { a: 0 } as any; remember(a); remember(b); remember([a, b]);',
      unfollowed: false,
    },
    {
      id: 'a-cycle-of-locals-that-reads-no-formal',
      body: 'let a: any = 0; let b: any = a; a = b; remember(a); remember(b);',
      unfollowed: false,
    },
    {
      id: 'a-cycle-of-locals-one-of-which-reads-a-formal',
      body: 'let a: any = p; let b: any = 0; b = a; a = b; remember(b);',
      unfollowed: true,
    },
    {
      id: 'a-formal-held-in-a-field-after-a-loose-read-of-a-local-of-no-formal',
      body: 'const a = 0; const b = [a, a]; remember(b); const c = p; if (c) { this.value = c; }',
      unfollowed: false,
    },
  ] as const)('$id', ({ body, unfollowed }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'reads.ts', `class C { constructor(p: any) { ${body} } }`);

    expect(unfollowedReads(constructorOf(parsed.sourceFile))).toBe(unfollowed);
  });
});

function constructorOf(root: Node): ConstructorDeclaration {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isConstructorDeclaration(node)) return node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  throw new Error('no constructor');
}
