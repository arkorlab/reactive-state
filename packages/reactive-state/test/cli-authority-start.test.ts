import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import type { AuthorityOptions } from '../src/authority/start.ts';
import { optionsOf, startOf } from '../src/cli/authority-start.ts';
import { type ComponentProgram, PROTOCOL_VERSION } from '../src/program.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { db } from './support/todo-app/db.ts';

/**
 * What the authority's process is told as it starts, by its arguments and its environment, and what
 * it starts its authority with of them: the process itself, of a real application, is
 * `cli-authority.test.ts`'s to show.
 */

const ENV = { REACTIVE_ENGINE_PORT: '4011', REACTIVE_ENGINE_TOKEN: 'token' };
/** What `reactive dev` gives the process: the directory the compile wrote, and the components'. */
const DIRECTORIES = ['/application/.reactive', '/application/src'];
const PORT = 4011;
/**
 * What a compile registers, of an application of nothing but a database: the test application's,
 * of its Drizzle in D1, which no case here opens.
 */
const APPLICATION: AuthorityOptions = {
  buildId: 'b_test',
  database: db,
  operations: { 'actions/own': { rename: () => 'renamed' } },
  programs: [],
};

/** A component's program as a compile writes it, judged alike for every viewer where `shareable`. */
function programOf(component: string, shareable: boolean): ComponentProgram {
  return {
    buildId: 'b_test',
    component,
    evaluate: () => null,
    protocolVersion: PROTOCOL_VERSION,
    ...(shareable && { shareable: true }),
    updaters: {},
    writable: [],
  };
}

/** A route as a compile registers it: a shell route's where `shell`. */
function routeOf(route: string, root: string, shell: boolean): RouteRegistration {
  return {
    blocking: true,
    middleware: [],
    page: `${route.slice(1)}/page.tsx`,
    params: ['projectId'],
    props: { projectId: 'projectId' },
    root,
    route,
    shared: false,
    ...(shell && {
      shell: { child: 'components/hub-contents', props: { projectId: 'projectId' } },
    }),
  };
}

/** A module of one operation, in a directory of its own: its file. */
function operationsFile(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'reactive-authority-start-'));
  onTestFinished(() => {
    rmSync(directory, { force: true, recursive: true });
  });
  const file = path.join(directory, 'checks.mjs');
  writeFileSync(file, 'export function double(value) {\n  return value * 2;\n}\n');
  return file;
}

describe("what the authority's process is told", () => {
  it("keeps the authority's database where `reactive dev` keeps it, of the two directories alone", () => {
    expect(startOf(DIRECTORIES, ENV)).toStrictEqual({
      operations: [],
      outDir: '/application/.reactive',
      port: PORT,
      shareChildren: true,
      shareViews: true,
      shellViews: true,
      srcDir: '/application/src',
      stateDir: '.data/authority',
      testMode: false,
      token: 'token',
    });
  });

  it('keeps the database in memory, or in the directory it is told', () => {
    expect(startOf([...DIRECTORIES, '--memory'], ENV).stateDir).toBeUndefined();
    expect(startOf([...DIRECTORIES, '--state-dir', '/state'], ENV).stateDir).toBe('/state');
  });

  it('shares no view and runs in test mode where it is told, and not otherwise', () => {
    const told = startOf([...DIRECTORIES, '--no-share-views', '--test-mode'], ENV);

    expect(told).toMatchObject({ shareChildren: true, shareViews: false, testMode: true });
  });

  it('shares no child where it is told, which says nothing of the views', () => {
    const told = startOf([...DIRECTORIES, '--no-share-children'], ENV);

    expect(told).toMatchObject({ shareChildren: false, shareViews: true, testMode: false });
  });

  it('answers no shell where it is told, which says nothing of the views or the children', () => {
    const told = startOf([...DIRECTORIES, '--no-shell-views'], ENV);

    expect(told).toMatchObject({ shareChildren: true, shareViews: true, shellViews: false });
    expect(startOf(DIRECTORIES, ENV).shellViews).toBe(true);
  });

  it.each([
    '65536',
    '-1',
    '4011.5',
    '',
    ' ',
    '1e2',
    '+1',
    '0x10',
    '99999999999999999999',
    undefined,
  ])('refuses port %s at startup, and says what it takes', (port) => {
    const refusal = (): unknown => startOf(DIRECTORIES, { ...ENV, REACTIVE_ENGINE_PORT: port });

    expect(refusal).toThrow('REACTIVE_ENGINE_PORT must be a decimal port from 0 to 65535');
    expect(refusal).toThrow('usage: authority.ts <outDir> <srcDir>');
  });

  it.each(['0', '1', '4011', '04011', '65535'])('takes port %s as a number', (port) => {
    expect(startOf(DIRECTORIES, { ...ENV, REACTIVE_ENGINE_PORT: port }).port).toBe(Number(port));
  });

  it('reads each module of operations by its id and its file, from where the process runs', () => {
    const told = startOf(
      [...DIRECTORIES, '--operations', 'tests/hub=checks/hub.mts', '--operations=other=/a=b.mjs'],
      ENV,
    );

    expect(told.operations).toStrictEqual([
      { file: path.resolve('checks/hub.mts'), id: 'tests/hub' },
      { file: '/a=b.mjs', id: 'other' },
    ]);
  });

  it.each([
    ['both places for the database', ['--memory', '--state-dir', '/state'], 'given together'],
    ['a directory of no name', ['--state-dir', ''], 'names no directory'],
    ['an option it does not know', ['--share-children'], "Unknown option '--share-children'"],
    ['a third directory', ['/application/other'], 'are both required'],
    ['operations of no file', ['--operations', 'tests/hub'], 'takes <id>=<file>'],
    ['operations of no id', ['--operations', '=checks/hub.mts'], 'takes <id>=<file>'],
    ['an id named twice', ['--operations', 'a=b.mjs', '--operations', 'a=c.mjs'], 'twice'],
  ])('refuses %s, and says what it takes', (_what, more, why) => {
    const refusal = (): unknown => startOf([...DIRECTORIES, ...more], ENV);

    expect(refusal).toThrow(why);
    expect(refusal).toThrow('usage: authority.ts <outDir> <srcDir>');
  });

  it('refuses a start of one directory, which names no components', () => {
    expect(() => startOf(['/application/.reactive'], ENV)).toThrow('are both required');
  });

  it.each([
    ['no token', {}],
    ['an empty one', { REACTIVE_ENGINE_TOKEN: '' }],
  ])('refuses a start of %s', (_what, env) => {
    expect(() => startOf(DIRECTORIES, env)).toThrow('REACTIVE_ENGINE_TOKEN is required.');
  });
});

describe('what the process starts its authority with', () => {
  it("starts `reactive dev`'s with the registry, the port, the token and its directory alone", async () => {
    const options = await optionsOf(APPLICATION, startOf(DIRECTORIES, ENV));

    expect(options).toStrictEqual({
      ...APPLICATION,
      port: PORT,
      stateDir: '.data/authority',
      token: 'token',
    });
  });

  it('names no directory of a database kept in memory', async () => {
    const options = await optionsOf(APPLICATION, startOf([...DIRECTORIES, '--memory'], ENV));

    expect(Object.hasOwn(options, 'stateDir')).toBe(false);
  });

  it('turns the sharing of views off, and the test mode on, where it is told', async () => {
    const told = startOf([...DIRECTORIES, '--no-share-views', '--test-mode'], ENV);

    await expect(optionsOf(APPLICATION, told)).resolves.toMatchObject({
      shareViews: false,
      testMode: true,
    });
  });

  it("takes the compile's judgement of each program back where it is told to share no child", async () => {
    const board = programOf('components/board', true);
    const note = programOf('components/note', false);
    const application = { ...APPLICATION, programs: [board, note] };

    const kept = await optionsOf(application, startOf(DIRECTORIES, ENV));
    const told = await optionsOf(
      application,
      startOf([...DIRECTORIES, '--no-share-children'], ENV),
    );

    expect(kept.programs).toStrictEqual([board, note]);
    expect(told.programs).toStrictEqual([
      { ...board, shareable: false },
      { ...note, shareable: false },
    ]);
    expect(Object.hasOwn(told, 'shareViews')).toBe(false);
  });

  it("takes the compile's judgement of each route back where it is told to answer no shell", async () => {
    const hub = routeOf('/hubs/[projectId]', 'components/hub', true);
    const board = routeOf('/boards/[projectId]', 'components/board', false);
    const application = { ...APPLICATION, routes: [hub, board] };

    const kept = await optionsOf(application, startOf(DIRECTORIES, ENV));
    const told = await optionsOf(application, startOf([...DIRECTORIES, '--no-shell-views'], ENV));

    expect(kept.routes).toStrictEqual([hub, board]);
    expect(told.routes).toStrictEqual([
      routeOf('/hubs/[projectId]', 'components/hub', false),
      board,
    ]);
    expect(Object.hasOwn(told, 'shareViews')).toBe(false);
  });

  it("loads a module of operations beside the application's, under the id it is given", async () => {
    const told = startOf([...DIRECTORIES, `--operations=tests/checks=${operationsFile()}`], ENV);

    const { operations = {} } = await optionsOf(APPLICATION, told);

    expect(Object.keys(operations)).toStrictEqual(['actions/own', 'tests/checks']);
    expect(operations['actions/own']).toBe(APPLICATION.operations?.['actions/own']);
    expect(
      Reflect.apply(operations['tests/checks']?.['double'] as () => unknown, undefined, [21]),
    ).toBe(42);
  });

  it('keeps a module under an id an object would not hold if it were assigned', async () => {
    const told = startOf([...DIRECTORIES, `--operations=__proto__=${operationsFile()}`], ENV);

    const { operations = {} } = await optionsOf(APPLICATION, told);

    expect(Object.hasOwn(operations, '__proto__')).toBe(true);
  });

  it("refuses a module under an id of the application's own, which it would run in the place of", async () => {
    const told = startOf([...DIRECTORIES, `--operations=actions/own=${operationsFile()}`], ENV);

    await expect(optionsOf(APPLICATION, told)).rejects.toThrow("a module of the application's own");
  });
});
