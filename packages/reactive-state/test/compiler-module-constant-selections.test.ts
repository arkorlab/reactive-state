import { describe, expect, it } from 'vitest';

import { tableNames } from '../src/compiler/database-handle.ts';
import { stateIn } from '../src/compiler/module-state.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('top-level constant selections', () => {
  it.each([
    ["const { title } = { title: 'board' };", undefined],
    ['const [key, { rows }] = [1, { rows: [] }];', 'rows'],
    ['const { title, ...rest } = { title: 1 };', 'rest'],
    ['const { value } = options;', 'value'],
  ] as const)('reads the state held by %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'application.ts', code);

    expect(stateIn(parsed.sourceFile, { handles: new Set() })).toBe(expected);
  });

  it('follows named table destructuring and constant aliases through imports', () => {
    using api = openTypeScript();
    using tables = parseModule(
      api,
      'tables.ts',
      "const { todos: rows, ['tasks']: items, [`notes`]: notes, [key]: unknown, ...others } = db; export const list = rows; export { others };",
    );
    using app = parseModule(
      api,
      'app.ts',
      "import { list, others } from './tables'; export const tasks = list; let variable = tasks;",
    );
    using third = parseModule(api, 'view.ts', "import { tasks } from './app';");
    const reading = {
      handlesOf: () => new Set(['db']),
      moduleOf: (specifier: string) => (specifier === './app' ? app.sourceFile : tables.sourceFile),
    };

    expect(tableNames(tables.sourceFile, reading)).toStrictEqual(
      new Set(['list', 'rows', 'items', 'notes']),
    );
    expect(tableNames(app.sourceFile, reading)).toStrictEqual(new Set(['list', 'tasks']));
    expect(tableNames(third.sourceFile, reading)).toStrictEqual(new Set());
  });
});
