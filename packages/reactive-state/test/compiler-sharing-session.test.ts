import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  type Identifier,
  isCallExpression,
  isIdentifier,
  isIfStatement,
  isImportDeclaration,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { defaultReadings } from '../src/compiler/answering-readings.ts';
import { applicationUsesOf } from '../src/compiler/application-modules.ts';
import { type ImportBinding, readImports } from '../src/compiler/imports.ts';
import { readMiddleware } from '../src/compiler/middleware.ts';
import { Modules } from '../src/compiler/modules.ts';
import type { Called } from '../src/compiler/reach-facts.ts';
import { Reach } from '../src/compiler/reach.ts';
import type {
  KeptAt,
  Readings,
  SharingContext,
  SharingSession,
  Written,
} from '../src/compiler/readings.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';

/**
 * What a judgement's `Reach` asks of the application's code it asks of the session it opens of the
 * readings (`Readings.sharing.open`): a stub session handed to the loader (`Modules`' readings), or
 * to the `Reach` itself, is what answers — each of its answers is what the `Reach` answers in turn.
 * So another answerer than the analyses may judge a route, and two answerers may judge one compile
 * over one loader. A route middleware's statements are read through the readings too
 * (`untrackedOf`), the loader's or those it is given.
 */

const fail = (reason: string): never => {
  throw new Error(reason);
};

/** No answer: what a stub says of a question no row gives an answer of. */
function none(): undefined {
  // A row gives the answers it reads.
}

/** Of no node, no name and no module: what a stub says of a question of whether, unless a row asks. */
function notSo(): boolean {
  return false;
}

/** Whatever a module of the application's reaches: every one. */
function all(): boolean {
  return true;
}

/** Of the module, `banner`: the name a stub says a node keeps, or reads that nothing tracks. */
function bannerOf(node: Node): Identifier | undefined {
  return isIdentifier(node) && node.text === 'banner' ? node : undefined;
}

/** What a stub says a node keeps: `banner`, written there. */
function bannerAt(node: Node): KeptAt | undefined {
  const name = bannerOf(node);
  return name && { at: node, kind: 'written', name };
}

/** The receiver of a call of a method, `orm` of `orm.delete('todos')`: what a stub says is kept. */
function receiverAt(node: Node): KeptAt | undefined {
  if (!isCallExpression(node) || !isPropertyAccessExpression(node.expression)) {
    return undefined;
  }
  const receiver = node.expression.expression;
  return isIdentifier(receiver) ? { at: node, kind: 'written', name: receiver } : undefined;
}

/** What a stub of the middleware's question says an `if` reads that nothing tracks: `said`. */
function ifReads(said: string): (node: Node) => string | undefined {
  return (node) => (isIfStatement(node) ? said : undefined);
}

/** A session that answers none of each question but what `answers` gives. */
function stubSession(answers: Partial<SharingSession> = {}): SharingSession {
  return {
    atLoadIn: none,
    built: notSo,
    calledPast: none,
    clientsOf: () => new Set(),
    database: undefined,
    databaseBuilds: notSo,
    handlesOf: () => new Set(),
    heldIn: none,
    keptAt: none,
    makes: notSo,
    operationsOf: () => new Map(),
    runsOffServer: notSo,
    runsUnrendered: notSo,
    untrackedAt: none,
    untrackedIn: none,
    writes: () => ({ firstIn: none, loadedIn: none }),
    ...answers,
  };
}

/** The imports `file` binds, as a component's are read. */
function bindingsOf(modules: Modules, file: string): readonly ImportBinding[] {
  const { sourceFile } = modules.parse(file, false);
  const declarations = sourceFile.statements.filter((each) => isImportDeclaration(each));
  const classify = (specifier: string): ReturnType<Modules['targetOf']> =>
    modules.targetOf(specifier, file);
  return readImports(declarations, sourceFile, classify, fail).modules.flatMap(
    (each) => each.bindings,
  );
}

/** Readings of `sharing` that open `session`, each context a `Reach` opens it of in `opened`. */
function sharingOf(
  session: SharingSession,
  opened: SharingContext[] = [],
  untrackedOf: (node: Node) => string | undefined = none,
): Readings['sharing'] {
  return {
    open: (_modules, context) => {
      opened.push(context);
      return session;
    },
    untrackedOf,
  };
}

describe('the questions a route’s judgement asks of the session it opens', () => {
  let api: API;
  let root: string;
  let src: string;
  /** The application's files, by what each is to the rows. */
  let files: Record<'child' | 'db' | 'middleware' | 'ops' | 'page' | 'remove' | 'store', string>;

  beforeAll(async () => {
    api = openTypeScript();
    const made = await mkdtemp(path.join(os.tmpdir(), 'reactive-state-sharing-session-'));
    root = realpathSync(made);
    src = path.join(root, 'src');
    const lib = path.join(src, 'lib');
    const directory = path.join(src, 'app', 'boards', '[projectId]');
    await mkdir(lib, { recursive: true });
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    );
    files = {
      child: path.join(lib, 'child.ts'),
      db: path.join(lib, 'db.ts'),
      middleware: path.join(directory, 'middleware.ts'),
      ops: path.join(lib, 'ops.ts'),
      page: path.join(lib, 'page.ts'),
      remove: path.join(lib, 'remove.ts'),
      store: path.join(lib, 'store.ts'),
    };
    const sources: Record<keyof typeof files, string> = {
      child:
        "import { counter } from '@/lib/store';\nexport const read = (): number => counter.size;\n",
      db: 'export const db = { todos: [] as string[] };\nexport const orm = { delete: (table: string): string => table };\n',
      middleware:
        "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';\nexport default (async ({ params }, next) => {\n  if (params.projectId === '') return new Response(null, { status: 404 });\n  return next();\n}) satisfies RouteMiddleware<{ projectId: string }>;\n",
      ops: "import { headers } from 'next/headers';\nexport const track = async (): Promise<unknown> => headers();\n",
      page: "import { db } from './db';\nexport const rows = (): string[] => db.todos;\nexport let banner = '';\nexport function setBanner(next: string): void {\n  banner = next;\n}\n",
      remove:
        "import { orm } from './db';\nexport function drop(): string {\n  return orm.delete('todos');\n}\n",
      store:
        'const made = (): Map<string, number> => new Map();\nexport const counter = made();\nexport function bump(key: string): void {\n  counter.set(key, (counter.get(key) ?? 0) + 1);\n}\n',
    };
    await Promise.all(
      Object.entries(sources).map(async ([name, text]) =>
        writeFile(files[name as keyof typeof files], text),
      ),
    );
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await rm(root, { force: true, recursive: true });
  });

  /** A loader whose readings open `session` for each `Reach`, each context recorded in `opened`. */
  function loaderOf(session: SharingSession, opened: SharingContext[] = []): Modules {
    return new Modules(api, src, undefined, {
      ...defaultReadings(),
      sharing: sharingOf(session, opened),
    });
  }

  it('opens one session as it is made, of what it is given', () => {
    const opened: SharingContext[] = [];
    using modules = loaderOf(stubSession(), opened);
    const named = { file: files.db, name: 'db' };
    const uses = applicationUsesOf(modules);
    const reach = new Reach(modules, named, [files.page], uses);

    expect(reach).toBeInstanceOf(Reach);
    expect(opened).toHaveLength(1);
    expect(opened[0]?.named).toBe(named);
    expect(opened[0]?.uses).toBe(uses);
    expect(opened[0]?.application.of([])).toContain(files.page);
  });

  it('answers what nothing tracks among nodes by the session', () => {
    const asked: boolean[] = [];
    const session = stubSession({
      untrackedIn: (_nodes, outsideFunctions) => {
        asked.push(outsideFunctions);
        return 'stub-untracked';
      },
    });
    using modules = loaderOf(session);
    const { sourceFile } = modules.parse(files.page, false);
    const reach = new Reach(modules, undefined);

    expect(reach.untrackedIn([sourceFile])).toBe('stub-untracked');
    expect(reach.untrackedIn([sourceFile], true)).toBe('stub-untracked');
    expect(asked).toStrictEqual([false, true]);
  });

  it('answers what a node keeps between calls by the session', () => {
    const session = stubSession({
      keptAt: bannerAt,
    });
    using modules = loaderOf(session);
    const { sourceFile } = modules.parse(files.page, false);

    expect(new Reach(modules, undefined).keptIn([sourceFile])?.name).toBe('banner');
  });

  it('takes a write through a Drizzle the session names for a commit', () => {
    using held = loaderOf(stubSession({ keptAt: receiverAt }));
    using committed = loaderOf(
      stubSession({ clientsOf: () => new Set(['orm']), keptAt: receiverAt }),
    );

    expect(
      new Reach(held, undefined).keptIn([held.parse(files.remove, false).sourceFile])?.name,
    ).toBe('orm');
    expect(
      new Reach(committed, undefined).keptIn([committed.parse(files.remove, false).sourceFile]),
    ).toBeUndefined();
  });

  it('skips what the session says runs elsewhere than as a part renders', () => {
    const session = stubSession({ keptAt: bannerAt, runsOffServer: all });
    using modules = loaderOf(session);
    const { sourceFile } = modules.parse(files.page, false);
    const reach = new Reach(modules, undefined);

    expect(reach.keptIn([sourceFile], true)).toBeUndefined();
    expect(reach.keptIn([sourceFile])?.name).toBe('banner');
  });

  it('reads what a page renders by the session’s reading of a node', () => {
    const session = stubSession({
      untrackedAt: (node) => bannerOf(node) && 'stub-at',
    });
    using modules = loaderOf(session);

    expect(new Reach(modules, undefined).renderedFacts(files.page).untracked).toBe('stub-at');
  });

  it('reads what a page renders that nothing tracks and what it keeps past skips of their own', () => {
    // What no render runs is skipped of the first; what the server never runs, of the second.
    const session = stubSession({
      keptAt: bannerAt,
      runsOffServer: notSo,
      runsUnrendered: all,
      untrackedAt: (node) => bannerOf(node) && 'stub-at',
    });
    using modules = loaderOf(session);
    const facts = new Reach(modules, undefined).renderedFacts(files.page);

    expect(facts.untracked).toBeUndefined();
    expect(facts.kept?.name).toBe('banner');
  });

  it('finds a use of the database by the names the session gives', () => {
    const session = stubSession({
      database: { file: files.db, name: 'db' },
      handlesOf: (sourceFile) => new Set(sourceFile.fileName === files.page ? ['db'] : []),
    });
    using modules = loaderOf(session);
    using bare = loaderOf(stubSession());

    expect(new Reach(modules, undefined).renderedFacts(files.page).database).toBe('db.todos');
    expect(new Reach(bare, undefined).renderedFacts(files.page).database).toBeUndefined();
  });

  it('holds no state of what the session says a builder, or a maker, made', () => {
    using modules = loaderOf(stubSession());
    using built = loaderOf(stubSession({ built: (_file, name) => name === 'counter' }));
    using made = loaderOf(
      stubSession({ makes: (file, name) => file === files.store && name === 'counter' }),
    );

    expect(
      new Reach(modules, undefined).childFacts(bindingsOf(modules, files.child), [], []).state,
    ).toStrictEqual({ file: files.store, name: 'counter' });
    expect(
      new Reach(built, undefined).childFacts(bindingsOf(built, files.child), [], []).state,
    ).toBeUndefined();
    expect(
      new Reach(made, undefined).childFacts(bindingsOf(made, files.child), [], []).state,
    ).toBeUndefined();
  });

  it('reads what modules run as they load by the session', () => {
    const asked: string[][] = [];
    const atLoadIn = (reached: Iterable<string>): string => {
      asked.push([...reached]);
      return 'stub-load';
    };
    using modules = loaderOf(stubSession({ atLoadIn, databaseBuilds: () => true }));
    using apart = loaderOf(stubSession({ atLoadIn }));

    expect(
      new Reach(modules, undefined).bindingFacts(bindingsOf(modules, files.child)).atLoad,
    ).toBe('stub-load');
    expect(asked).toStrictEqual([[files.store]]);
    expect(
      new Reach(apart, undefined).bindingFacts(bindingsOf(apart, files.child)).atLoad,
    ).toBeUndefined();
  });

  it('reaches the operations the session says a module may call', () => {
    const calls = (file: string): ReadonlyMap<string, string> =>
      new Map(file === files.page ? [[files.ops, 'track']] : []);
    using modules = loaderOf(stubSession({ operationsOf: calls }));
    using bare = loaderOf(stubSession());

    expect(new Reach(modules, undefined).facts([files.page], all, true).request).toBe(
      'next/headers',
    );
    expect(new Reach(bare, undefined).facts([files.page], all, true).request).toBeUndefined();
  });

  it('finds what is past a call by the session', () => {
    const called: Called = {
      facts: { untracked: 'Date' },
      module: 'lib/ops.ts',
      operation: 'track',
    };
    const handed: (ReadonlyMap<string, string> | undefined)[] = [];
    const within: unknown[] = [];
    const session = stubSession({
      calledPast: (_reached, _reading, own) => {
        handed.push(own);
        return called;
      },
      operationsOf: (_file, _sourceFile, code) => {
        within.push(code);
        return new Map([[files.ops, 'track']]);
      },
    });
    using modules = loaderOf(session);
    const reach = new Reach(modules, undefined);
    const { sourceFile } = modules.parse(files.page, false);
    const code = { nodes: [...sourceFile.statements], sourceFile };

    expect(reach.renderedFacts(files.page).called).toBe(called);
    expect(reach.calledBy(files.page, [], code)).toBe(called);
    expect(within.at(-1)).toBe(code);
    expect(handed).toStrictEqual([undefined, new Map([[files.ops, 'track']])]);
  });

  it('reads what other modules write by the session, made at the first ask', () => {
    const written: Written = { holder: files.store, name: 'counter', writer: files.page };
    const loaded: Written = { holder: files.store, name: 'counter', writer: files.ops };
    const made: { files: readonly string[]; importers: readonly string[] | undefined }[] = [];
    const session = stubSession({
      writes: (application, importers) => {
        made.push({ files: application, importers });
        return {
          firstIn: (asked) => (asked.includes(files.store) ? written : undefined),
          loadedIn: () => loaded,
        };
      },
    });
    using modules = loaderOf(session);
    const between = new Reach(modules, undefined);

    expect(between.writtenIn([files.child], [files.child])).toBe(written);
    expect(between.loadWrittenIn([files.child], [files.child])).toBe(loaded);
    expect(made).toHaveLength(1);
    expect(made[0]?.importers).toBe(made[0]?.files);

    const atLoad = new Reach(modules, undefined);

    expect(atLoad.loadWrittenIn([files.child], [files.child])).toBe(loaded);
    expect(made).toHaveLength(2);
    expect(made[1]?.importers).toBeUndefined();
  });

  it('reads what a shell reaches besides by the session, of a shell alone', () => {
    const shells: boolean[] = [];
    const held = { file: files.store, name: 'counter' };
    const session = stubSession({
      heldIn: (_files, application, shell) => {
        shells.push(shell);
        return shell && application().includes(files.child) ? held : undefined;
      },
    });
    using modules = loaderOf(session);
    const reach = new Reach(modules, undefined);
    const bindings = bindingsOf(modules, files.child);

    expect(reach.childFacts(bindings, [], [files.child]).held).toBeUndefined();
    expect(reach.childFacts(bindings, [], [files.child], true).held).toStrictEqual(held);
    expect(shells).toStrictEqual([false, true]);
  });

  it('judges by the answerer each Reach is given, over one loader', () => {
    const opened: SharingContext[] = [];
    using modules = loaderOf(stubSession({ untrackedIn: () => 'loader' }), opened);
    const { sourceFile } = modules.parse(files.page, false);
    const one = new Reach(modules, undefined, undefined, {
      sharing: sharingOf(stubSession({ untrackedIn: () => 'one' })),
    });
    const other = new Reach(modules, undefined, undefined, {
      sharing: sharingOf(stubSession({ untrackedIn: () => 'other' })),
    });
    const loader = new Reach(modules, undefined);

    expect(one.untrackedIn([sourceFile])).toBe('one');
    expect(other.untrackedIn([sourceFile])).toBe('other');
    expect(loader.untrackedIn([sourceFile])).toBe('loader');
    expect(opened).toHaveLength(1);
  });

  it('reads a route middleware’s statements by the readings', () => {
    const readings = {
      ...defaultReadings(),
      sharing: sharingOf(stubSession(), [], ifReads('loader')),
    };
    using modules = new Modules(api, src, undefined, readings);
    const id = 'boards/[projectId]';
    const given = sharingOf(stubSession(), [], ifReads('given'));

    expect(readMiddleware({ file: files.middleware, id, modules }).guard?.untracked).toBe('loader');
    expect(
      readMiddleware({ file: files.middleware, id, modules, sharing: given }).guard?.untracked,
    ).toBe('given');
  });
});
