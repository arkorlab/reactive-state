import {
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isFunctionDeclaration,
  isImportDeclaration,
  isVariableStatement,
  type SourceFile,
} from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type ImportOrigin, type Reading, valueKind } from '../src/compiler/language-values.ts';
import { localsOf } from '../src/compiler/load-time-writes.ts';
import { freeReads } from '../src/compiler/scope.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** A module whose `unsafe` is the application's, as an import of a module that is not apart. */
const IMPORT = "import { unsafe } from './app';\n";

/** How `source`'s names are read, as a module's code is read as it loads (`Reading`). */
function readingOf(sourceFile: SourceFile): Reading {
  const imports = new Map<string, ImportOrigin>();
  const declared = new Set<string>();
  const functions = new Map<string, FunctionDeclaration>();
  for (const statement of sourceFile.statements) {
    if (isImportDeclaration(statement)) {
      imports.set('unsafe', 'application');
      declared.add('unsafe');
    } else if (isFunctionDeclaration(statement) && statement.name !== undefined) {
      declared.add(statement.name.text);
      functions.set(statement.name.text, statement);
    } else if (isVariableStatement(statement)) {
      for (const each of statement.declarationList.declarations) {
        declared.add(each.name.getText(sourceFile));
      }
    }
  }
  return {
    answers: new Map(),
    declared,
    following: new Set(),
    frames: [],
    free: new Set(freeReads(sourceFile)),
    functions,
    imports,
    judged: new Map(),
    locals: new Map(),
    made: new Map(),
    owned: new Map(),
  };
}

/** A function `f`, and the names its body writes into, as `localsOf` notes them. */
interface Written {
  readonly id: string;
  readonly source: string;
  readonly names: readonly string[];
}

const WRITTEN: readonly Written[] = [
  {
    id: 'a parameter aliased by a constant is written under the parameter',
    names: ['p'],
    source: 'function f(p) { const q = p; q.run = unsafe; return p; }',
  },
  {
    id: 'a parameter aliased twice is written under the parameter',
    names: ['p'],
    source: 'function f(p) { const q = p; const r = q; r.run = unsafe; return p; }',
  },
  {
    id: 'a member of a parameter, held by a constant, is written under the parameter',
    names: ['p'],
    source: 'function f(p) { const q = p.inner; q.run = unsafe; return p; }',
  },
  {
    id: 'a name taken from a parameter by a pattern is written under the parameter',
    names: ['p'],
    source: 'function f(p) { const { inner } = p; inner.run = unsafe; return p; }',
  },
  {
    id: 'a call that changes a parameter through its alias is written under the parameter',
    names: ['p'],
    source: 'function f(p) { const q = p.list; q.push(unsafe); return p; }',
  },
  {
    id: 'a write into the parameter itself stays under the parameter',
    names: ['p'],
    source: 'function f(p) { p.run = unsafe; return p; }',
  },
  {
    id: 'an alias of a name the function declares ends at that name',
    names: ['own'],
    source: 'function f() { const own = {}; const q = own; q.run = unsafe; return own; }',
  },
  {
    id: 'an alias of a name the function does not declare stays under the alias',
    names: ['q'],
    source: 'function f() { const q = outer; q.run = unsafe; return q; }',
  },
  {
    id: 'a parameter and a name of its own alias end at each',
    names: ['own', 'p'],
    source:
      'function f(p) { const own = {}; const a = p; const b = own; a.run = unsafe; b.run = unsafe; return own; }',
  },
];

/** What a call of `f` handed `{}` answers: what a write through an alias into its parameter makes. */
interface Answer {
  readonly id: string;
  readonly source: string;
  readonly kind: string;
}

const ANSWERS: readonly Answer[] = [
  {
    id: 'the application written through an alias makes the parameter the application',
    kind: 'application',
    source: 'function f(p) { const q = p; q.run = unsafe; return p; }',
  },
  {
    id: 'the application written through two aliases makes the parameter the application',
    kind: 'application',
    source: 'function f(p) { const q = p; const r = q; r.run = unsafe; return p; }',
  },
  {
    id: 'the application written into a member held by a constant makes the parameter it',
    kind: 'application',
    source: 'function f(p) { const q = p.inner; q.run = unsafe; return p; }',
  },
  {
    id: 'the application written into the parameter itself makes it the application',
    kind: 'application',
    source: 'function f(p) { p.run = unsafe; return p; }',
  },
  {
    id: 'text written through an alias leaves the parameter harmless',
    kind: 'harmless',
    source: "function f(p) { const q = p; q.run = 'text'; return p; }",
  },
  {
    id: 'an alias nothing is written through leaves the parameter harmless',
    kind: 'harmless',
    source: 'function f(p) { const q = p; return q.run ?? p; }',
  },
];

/** Whether `name` is the one the module imports (`localsOf`). */
function imported(name: Identifier): boolean {
  return name.text === 'unsafe';
}

/** The first function `sourceFile` declares. */
function functionOf(sourceFile: SourceFile): FunctionDeclaration {
  const found = sourceFile.statements.find((each) => isFunctionDeclaration(each));
  if (found === undefined) {
    throw new Error('the source declares no function');
  }
  return found;
}

/** What the last statement of `sourceFile`, a constant, is declared of. */
function lastInitializer(sourceFile: SourceFile): Expression {
  const statement = sourceFile.statements.at(-1);
  const found =
    statement !== undefined && isVariableStatement(statement)
      ? statement.declarationList.declarations[0]?.initializer
      : undefined;
  if (found === undefined) {
    throw new Error('the source ends with no constant');
  }
  return found;
}

describe('what a function writes through an alias of its parameter', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.each(WRITTEN)('$id', ({ names, source }) => {
    using parsed = parseModule(api, 'aliases.ts', source);
    const written = [...localsOf(functionOf(parsed.sourceFile), imported).writes.keys()];

    expect(written.toSorted((left, right) => left.localeCompare(right))).toStrictEqual(names);
  });

  it.each(ANSWERS)('$id', ({ kind, source }) => {
    using parsed = parseModule(api, 'aliases.ts', `${IMPORT}${source}\nconst x = f({});`);
    const { sourceFile } = parsed;

    expect(valueKind(lastInitializer(sourceFile), readingOf(sourceFile))).toBe(kind);
  });
});
