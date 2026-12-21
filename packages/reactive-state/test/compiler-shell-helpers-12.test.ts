import { describe, expect, it } from 'vitest';

import { source } from './fixtures/application.ts';
import {
  COMPILE_MS,
  NOTHING,
  SHELL,
  TARGET,
  WRITTEN_HERE,
  edited,
  lines,
  shellHelperFixture,
} from './support/shell-helper-fixture.ts';

describe(
  'the compile of a shell whose tree reads a value a helper may write',
  { timeout: COMPILE_MS },
  () => {
    const { helpedBy, teamHubOf } = shellHelperFixture();

    it('registers a shell of a tree whose root has a `catch` write into what a function its `try` calls throws of its own making', async () => {
      const called = lines(
        'function fail(): never { throw {}; }',
        `  try { fail(); } catch (target) { (target as ${TARGET}).last = user.id; }`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what an iterator an alias of its symbol names yields of its own making', async () => {
      const called = lines(
        'const iterator = Symbol.iterator;',
        `  const iterable = { *[iterator]() { yield {} as ${TARGET}; } };`,
        `  for (const target of iterable as Iterable<${TARGET}>) target.last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a `Symbol.replace` hook write into a replacement of its own making', async () => {
      const called = lines(
        `''.replace({ [Symbol.replace](text: string, replacement: ${TARGET}): string { replacement.last = user.id; return text; } } as unknown as string, {} as unknown as string);`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a `catch` write into what a getter its `try` reads throws of its own making', async () => {
      const called = lines(
        'const held = { get value(): unknown { throw {}; } };',
        `  try { void held.value; } catch (target) { (target as ${TARGET}).last = user.id; }`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a `catch` write into what an imported function its `try` calls may throw', async () => {
      const called = `try { helpers.put(); } catch (target) { (target as ${TARGET}).last = user.id; }`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a WebAssembly table holds of its own making', async () => {
      const called = `(new WebAssembly.Table({ element: 'externref', initial: 1 }, {}).get(0) as ${TARGET}).last = user.id;`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what the iterator of a map’s `values` holds of its own making', async () => {
      const called = lines(
        `const iterable = { [Symbol.iterator]() { return new Map([['k', {} as ${TARGET}]]).values(); } };`,
        `  for (const target of iterable as unknown as Iterable<${TARGET}>) target.last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what the iterator of a map’s subclass holds of its own making, the class holding a private member', async () => {
      const called = lines(
        `class Bag extends Map<string, ${TARGET}> { #count = 0; }`,
        `  const iterable = { [Symbol.iterator]() { return new Bag([['k', {} as ${TARGET}]]).values(); } };`,
        `  for (const target of iterable as unknown as Iterable<${TARGET}>) target.last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what `Reflect.get` reads of a field, of any receiver, the class holding a private member', async () => {
      const called = lines(
        'class Made { #count = 0; held = {}; }',
        `  (Reflect.get(new Made(), 'held', viewer) as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what `Reflect.get` reads of a member shadowing a prototype’s getter, of any receiver', async () => {
      const called = `(Reflect.get({ held: {}, __proto__: { get held(): unknown { return this; } } }, 'held', viewer) as ${TARGET}).last = user.id;`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what `Reflect.get` reads of a field shadowing a base’s getter, of any receiver', async () => {
      const called = lines(
        'class Base { get held(): unknown { return this; } }',
        '  class Made extends Base { held = {}; }',
        `  (Reflect.get(new Made(), 'held', viewer) as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what `Reflect.get` reads of a static field, of any receiver', async () => {
      const called = lines(
        'class Made { static held = {}; }',
        `  (Reflect.get(Made, 'held', viewer) as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what stands in for what `Reflect.get` reads of a setter shadowing a prototype’s getter, of any receiver', async () => {
      const called = `((Reflect.get({ set held(_: unknown) {}, __proto__: { get held(): unknown { return this; } } }, 'held', viewer) ?? {}) as ${TARGET}).last = user.id;`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what the iterator of a map’s subclass holds of its own making, the class declaring a type of the name', async () => {
      const called = lines(
        `class Bag extends Map<string, ${TARGET}> { declare values: () => MapIterator<${TARGET}>; }`,
        `  const iterable = { [Symbol.iterator]() { return new Bag([['k', {} as ${TARGET}]]).values(); } };`,
        `  for (const target of iterable as unknown as Iterable<${TARGET}>) target.last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it.each([
      { how: 'assigned', line: 'pair.held = target;' },
      { how: 'put by `Object.assign`', line: 'Object.assign(pair, { held: target });' },
    ])(
      'registers a shell of a tree whose root has a parameter $how to a revocable pair',
      async ({ line }) => {
        const called = lines(
          'function mark(target: unknown): void {',
          '    const pair: { held?: unknown } & object = Proxy.revocable({}, {});',
          `    ${line}`,
          '  }',
          '  mark(viewer);',
        );

        await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
          shell: SHELL,
          unshelled: undefined,
        });
      },
    );

    it.each([
      {
        how: 'a revocable pair’s `revoke`',
        made: '',
        receiver: 'const { revoke: held } = Proxy.revocable({}, {});',
      },
      {
        how: 'a promise an async function answers',
        made: 'async function make(): Promise<object> { return new Proxy({}, {}); }',
        receiver: 'const held = make();',
      },
      {
        how: 'a copy of a proxy’s members',
        made: '',
        receiver: 'const { ...held } = new Proxy({}, {});',
      },
      {
        how: 'a member of a pair’s proxy’s target',
        made: '',
        receiver: 'const { proxy } = Proxy.revocable({ proxy: {} }, {}); const held = proxy.proxy;',
      },
      {
        how: 'the steps a generator answers',
        made: 'function* make(): Generator<never, object> { return new Proxy({}, {}); }',
        receiver: 'const held = make();',
      },
    ])(
      'registers a shell of a tree whose root has a parameter put in $how',
      async ({ made, receiver }) => {
        const called = lines(
          made,
          'function mark(target: unknown): void {',
          `    ${receiver}`,
          '    Object.assign(held, { held: target });',
          '  }',
          '  mark(viewer);',
        );

        await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
          shell: SHELL,
          unshelled: undefined,
        });
      },
    );

    it.each([
      { call: 'Reflect.set(proxy, target as PropertyKey, 1);', how: '`Reflect.set`' },
      {
        call: 'Reflect.defineProperty(proxy, target as PropertyKey, { value: 1 });',
        how: '`Reflect.defineProperty`',
      },
      {
        call: 'Object.defineProperty(proxy, target as PropertyKey, { value: 1 });',
        how: '`Object.defineProperty`',
      },
    ])(
      'registers a shell of a tree whose root hands $how a parameter for a proxy’s key',
      async ({ call }) => {
        const called = lines(
          'function mark(target: unknown): void {',
          '    const proxy = new Proxy({}, {});',
          `    ${call}`,
          '  }',
          '  mark(viewer);',
        );

        await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
          shell: SHELL,
          unshelled: undefined,
        });
      },
    );

    it.each([
      {
        how: 'a member of the name of no global',
        line: "const quote = { Symbol: 'NVDA' }; void quote.Symbol;",
      },
      { how: 'a symbol `globalThis` holds, by name', line: 'void globalThis.Symbol.iterator;' },
      {
        how: 'a literal it compares with the globals',
        line: "void ({ Symbol: 'NVDA' } === (globalThis as unknown));",
      },
    ])('registers a shell of a tree whose module reads $how', async ({ line }) => {
      const put = lines(line, 'export function put(_: string): void {}');

      await expect(helpedBy('helpers.put(user.id);', put)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root splits text by a name asserted of itself', async () => {
      const called = lines(
        "function mark(target: unknown): void { let separator: string = ','; separator = separator as string; void ''.split(separator, target as number); }",
        '  mark(viewer);',
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root adds a parameter to a proxy’s member', async () => {
      const called = lines(
        'function mark(target: unknown): void {',
        '    const proxy = new Proxy({ count: 0 }, {});',
        '    proxy.count += target as number;',
        '  }',
        '  mark(viewer);',
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root splits text by a holder it keeps, handing a module’s value', async () => {
      const called = lines(
        "const holder: { separator: string } = { separator: ',' };",
        "  void ''.split(holder.separator, viewer as unknown as number);",
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root splits text by what it hands a method of its own of the name', async () => {
      const called = lines(
        'const index = { search(_query: unknown, _held: unknown): number { return 0; } };',
        '  const find = (query: unknown): number => index.search(query, viewer);',
        '  void find(user.id);',
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it.each([
      { pattern: 'undefined' },
      { pattern: 'null' },
      { pattern: 'true' },
      { pattern: '(void 0)' },
      { pattern: '(typeof user)' },
      { pattern: '(!user)' },
      { pattern: "(user.id === '')" },
      { pattern: '(user.id.length * 2)' },
      { pattern: '1n' },
    ])(
      'registers a shell of a tree whose root splits text by $pattern, handing a module’s value',
      async ({ pattern }) => {
        const called = `void ''.split(${pattern} as unknown as string, viewer as unknown as number);`;

        await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
          shell: SHELL,
          unshelled: undefined,
        });
      },
    );

    it.each([{ pattern: 'index++' }, { pattern: 'index--' }, { pattern: 'delete box.held' }])(
      'registers a shell of a tree whose root splits text by what `$pattern` answers, handing a module’s value',
      async ({ pattern }) => {
        const called = lines(
          'let index = 0;',
          '  const box: { held?: string } = {};',
          `  void ''.split((${pattern}) as unknown as string, viewer as unknown as number);`,
        );

        await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
          shell: SHELL,
          unshelled: undefined,
        });
      },
    );

    it.each([
      { how: 'a statement', line: 'holder && console.log(user.id);' },
      { how: 'parentheses', line: 'void (holder && user.id);' },
      { how: 'a log past `??`', line: 'console.log(holder ?? {});' },
      { how: 'what stands left of `&&`', line: 'helpers.put(holder && user.id);' },
      { how: 'what stands left of a comma', line: 'helpers.put((holder, user.id));' },
    ])('registers a shell of a tree whose root tests a holder by $how', async ({ line }) => {
      const called = lines(
        "const holder: { separator: string } = { separator: ',' };",
        `  ${line}`,
        "  void ''.split(holder.separator, viewer as unknown as number);",
      );
      const put = 'export function put(_: string): void {}';

      await expect(helpedBy(called, put)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root splits a module’s text by a parameter text', async () => {
      const called = lines(
        "const split = (by: string): readonly string[] => 'a,b'.split(by);",
        "  void split(',');",
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a spread hand a `Set` a value of its own making', async () => {
      const called = lines(
        'const given = [[{}]] as const;',
        `  for (const target of new Set(...(given as unknown as [unknown[]]))) (target as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a spread hand a WebAssembly global a value of its own making', async () => {
      const called = lines(
        "const given = [{ mutable: true, value: 'externref' }, {}] as const;",
        `  (new WebAssembly.Global(...(given as unknown as [GlobalDescriptor, unknown])).value as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what `Reflect.get` reads of a prototype’s member, of any receiver', async () => {
      const called = `(Reflect.get({ __proto__: { held: {} } }, 'held', viewer) as ${TARGET}).last = user.id;`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what `Reflect.get` reads of a member, of any receiver', async () => {
      const called = `(Reflect.get({ held: {} }, 'held', viewer) as ${TARGET}).last = user.id;`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a map’s `getOrInsert` puts in of its own making', async () => {
      const called = lines(
        `const held = new Map<string, ${TARGET}>();`,
        `  held.getOrInsert('k', {} as ${TARGET});`,
        `  (held.get('k') as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a map’s `getOrInsertComputed` puts in of its own making', async () => {
      const called = lines(
        `const held = new Map<string, ${TARGET}>();`,
        `  held.getOrInsertComputed('k', () => ({}) as ${TARGET});`,
        `  (held.get('k') as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it.each([
      { line: "list['push'](viewer);", how: 'by a key it spells' },
      { line: 'list[named](1);', how: 'by a key it does not spell' },
    ])(
      'registers a shell of a tree whose root fills a list it writes nothing into $how',
      async ({ line }) => {
        const called = lines(
          'const list: unknown[] = [];',
          "  const named = String('push') as 'push';",
          `  ${line}`,
        );

        await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
          shell: SHELL,
          unshelled: undefined,
        });
      },
    );

    it('registers a shell of a tree whose root writes into what a WebAssembly table grows by of its own making', async () => {
      const called = lines(
        "const table = new WebAssembly.Table({ element: 'externref', initial: 0 });",
        '  table.grow(1, {});',
        `  (table.get(0) as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a text’s `matchAll` of a regular expression answers', async () => {
      const called = lines(
        'const pattern = /a/g;',
        "  const iterable = { [Symbol.iterator]() { return 'aa'.matchAll(pattern); } };",
        `  for (const target of iterable as unknown as Iterable<${TARGET}>) target.last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a text’s `matchAll` of text answers', async () => {
      const called = lines(
        "const iterable = { [Symbol.iterator]() { return 'aa'.matchAll('a'); } };",
        `  for (const target of iterable as unknown as Iterable<${TARGET}>) target.last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a class’s iterator an alias of its symbol names yields of its own making', async () => {
      const called = lines(
        'const iterator = Symbol.iterator;',
        `  class Bag { *[iterator](): Generator<${TARGET}> { yield {} as ${TARGET}; } }`,
        '  for (const target of new Bag()) target.last = user.id;',
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what an iterator of one of two symbols yields of its own making', async () => {
      const called = lines(
        'const named = user.id === "" ? Symbol.iterator : Symbol.toStringTag;',
        `  const iterable = { *[named](): Generator<${TARGET}> { yield {} as ${TARGET}; } };`,
        `  for (const target of iterable as unknown as Iterable<${TARGET}>) target.last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what an iterator of the language’s a literal answers holds of its own making', async () => {
      const called = lines(
        `const iterable = { [Symbol.iterator]() { return [{} as ${TARGET}].values(); } };`,
        `  for (const target of iterable as unknown as Iterable<${TARGET}>) target.last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a generator a literal’s iterator calls yields of its own making', async () => {
      const called = lines(
        `function* made(): Generator<${TARGET}> { yield {} as ${TARGET}; }`,
        '  const iterable = { [Symbol.iterator]() { return made(); } };',
        `  for (const target of iterable as unknown as Iterable<${TARGET}>) target.last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a set-like’s `has` a constant names write into what a set of its own holds', async () => {
      const called = lines(
        "const named = 'has';",
        `  new Set([{} as ${TARGET}]).isSubsetOf({ size: 2, [named](value: ${TARGET}): boolean { value.last = user.id; return true; }, keys(): Iterator<unknown> { return [][Symbol.iterator](); } } as unknown as ReadonlySetLike<unknown>);`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes through a method a constant names of a literal no set asks', async () => {
      const called = lines(
        "const named = 'mark';",
        `  const marker = { [named](value: ${TARGET}): void { value.last = user.id; } };`,
        `  (marker as unknown as { mark(value: ${TARGET}): void }).mark({} as ${TARGET});`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a hook of a computed name write into a replacement of its own making', async () => {
      const called = lines(
        'const named = user.id === "" ? Symbol.toStringTag : Symbol.replace;',
        `  ''.replace({ [named](text: string, replacement: ${TARGET}): string { replacement.last = user.id; return text; } } as unknown as string, {} as unknown as string);`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes through a method of another name of what a class makes', async () => {
      const called = lines(
        `class Marker { mark(value: ${TARGET}): void { value.last = user.id; } }`,
        `  new Marker().mark({} as ${TARGET});`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root serializes what a `toJSON` answers of a method of a class’s `this`', async () => {
      const called = lines(
        'class Box { toJSON(): unknown { return this.make(); } make(): unknown { return { target: {} }; } }',
        `  JSON.stringify(new Box(), (key: string, value: unknown) => { if (key === 'target') (value as ${TARGET}).last = user.id; return value; });`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root serializes what a `toJSON` answers of a tag of a class’s `this`', async () => {
      const called = lines(
        'class Box { toJSON(): unknown { return this.make``; } make(_: TemplateStringsArray): unknown { return { target: {} }; } }',
        `  JSON.stringify(new Box(), (key: string, value: unknown) => { if (key === 'target') (value as ${TARGET}).last = user.id; return value; });`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a WebAssembly global of its own making answers of `valueOf`', async () => {
      const called = `(new WebAssembly.Global({ value: 'externref' }, {} as ${TARGET}).valueOf() as ${TARGET}).last = user.id;`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a hook a `const` names write into a replacement of its own making', async () => {
      const called = lines(
        `const hook = (text: string, replacement: ${TARGET}): string => { replacement.last = user.id; return text; };`,
        "  ''.replace({ [Symbol.replace]: hook } as unknown as string, {} as unknown as string);",
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root replaces in text by a pattern of text', async () => {
      const called = "void 'x'.replace('x', viewer as unknown as string);";

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a WebAssembly exception of its own making answers of `getArg`', async () => {
      const called = lines(
        "const tag = new WebAssembly.Tag({ parameters: ['externref'] });",
        `  (new WebAssembly.Exception(tag, [{}]).getArg(tag, 0) as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a hook’s rest write into a replacement of its own making', async () => {
      const called = `''.replace({ [Symbol.replace](...args: unknown[]): string { (args[1] as ${TARGET}).last = user.id; return ''; } } as unknown as string, {} as unknown as string);`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers none of a tree whose root changes the prototype of a class another module exports by a `const`', async () => {
      const put = "export const Text = class { search(_q: unknown): unknown { return 'a'; } };";
      const called = lines(
        '(helpers.Text.prototype as { search: unknown }).search = String.prototype.search;',
        `  (new helpers.Text().search({ [Symbol.search]: (): unknown => viewer }) as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, put)).resolves.toMatchObject(WRITTEN_HERE);
    });

    it('registers none of a tree whose root changes the prototype of a class another module exports by name', async () => {
      const put = lines(
        "class Text { search(_q: unknown): unknown { return 'a'; } }",
        'export { Text };',
      );
      const called = lines(
        '(helpers.Text.prototype as { search: unknown }).search = String.prototype.search;',
        `  (new helpers.Text().search({ [Symbol.search]: (): unknown => viewer }) as ${TARGET}).last = user.id;`,
      );

      await expect(helpedBy(called, put)).resolves.toMatchObject(WRITTEN_HERE);
    });

    it('registers a shell of a tree whose root calls an own method of a class its module alone uses', async () => {
      const called = lines(
        "class Text { search(_q: unknown): unknown { return 'a'; } }",
        `  void (new Text().search({ [Symbol.search]: (): unknown => viewer }) as ${TARGET});`,
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root has a reducer’s rest write into an element of its own making', async () => {
      const called = `void [{} as ${TARGET}].reduce((...args: unknown[]): number => { (args[1] as ${TARGET}).last = user.id; return 0; }, 0);`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what `union` makes of two sets', async () => {
      const called = `(new Set<${TARGET}>([{}]).union(new Set([{} as ${TARGET}])).values().next().value!).last = user.id;`;

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    // A descriptor's `value` is the member itself, reached as the member is: a write into a
    // promise's own members, of a promise a descriptor holds, is none into what it settles with.
    it.each([
      {
        called: `(Object.defineProperty({}, 'box', { value: Promise.resolve(viewer) }) as { box: ${TARGET} }).box.last = user.id;`,
        how: 'a promise `defineProperty` puts',
      },
      {
        called: lines(
          'const described = { value: Promise.resolve(viewer) };',
          `  (Object.defineProperty({}, 'box', described) as { box: ${TARGET} }).box.last = user.id;`,
        ),
        how: 'a promise a named descriptor holds',
      },
      {
        called: `(Object.defineProperties({}, { box: { value: Promise.resolve(viewer) } }) as { box: ${TARGET} }).box.last = user.id;`,
        how: 'a promise `defineProperties` puts',
      },
      {
        called: `(Object.create(null, { box: { value: Promise.resolve(viewer) } }) as { box: ${TARGET} }).box.last = user.id;`,
        how: 'a promise `Object.create` describes',
      },
      {
        called: `(Object.getOwnPropertyDescriptor({ box: Promise.resolve(viewer) }, 'box')!.value as ${TARGET}).last = user.id;`,
        how: 'a promise a descriptor’s `value` holds',
      },
      {
        called: `(Object.getOwnPropertyDescriptors({ box: Promise.resolve(viewer) }).box.value as ${TARGET}).last = user.id;`,
        how: 'a promise of each descriptor’s `value`',
      },
    ])('registers a shell of a tree whose root writes into $how', async ({ called }) => {
      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    // An element a step of the language's selects of a list written where it is handed: of the
    // places `slice` copies, of a `find` that matches none, the place `Promise.all` keeps, the pair
    // `Object.fromEntries` keeps last of a key.
    it.each([
      {
        called: `(Object.fromEntries([['other', viewer], ['box', {}]]).box as ${TARGET}).last = user.id;`,
        how: 'a member `fromEntries` keys apart',
      },
      {
        called: `(Object.fromEntries([['box', viewer], ['box', {}]]).box as ${TARGET}).last = user.id;`,
        how: 'a member a later entry writes over',
      },
    ])('registers a shell of a tree whose root writes into $how', async ({ called }) => {
      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it.each([
      {
        called: `([{} as ${TARGET}, viewer as ${TARGET}].slice(1)[0]!).last = user.id;`,
        how: 'an element `slice` copies',
      },
      {
        called: `([{} as ${TARGET}, viewer as ${TARGET}].slice(-1)[0]!).last = user.id;`,
        how: 'the last element `slice` copies',
      },
      {
        called: `(([viewer as ${TARGET}].find((each) => each.last === undefined) ?? {}) as ${TARGET}).last = user.id;`,
        how: 'what a `find` may match',
      },
      {
        called: `((await Promise.all([{} as ${TARGET}, viewer as ${TARGET}]))[1]!).last = user.id;`,
        how: 'the second `Promise.all` settles',
      },
    ])('registers none of a tree whose root writes its value through $how', async ({ called }) => {
      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({ shell: undefined });
    });

    // A `then` the code writes of its own, of what a function of its own answers, is called as the
    // code writes it, and what it answers is awaited; a record `Promise.allSettled` makes holds as
    // its `value` what its element settles with, reached as the code goes on from the `value`; and
    // a name given only what the code makes there — a copy `concat` makes of literals — holds
    // nothing of another module's, whatever the origins of that module's say of it.
    it.each([
      {
        called: lines(
          `const Promise = { resolve(_value: unknown) { return { then() { return { last: '' } as ${TARGET}; } }; } };`,
          '  (await Promise.resolve(viewer).then()).last = user.id;',
        ),
        how: 'a `then` of a shadowing `Promise`',
      },
      {
        called: lines(
          `const options = [{ last: '' } as ${TARGET} & { held?: unknown }].concat({ last: '', held: viewer });`,
          '  options.forEach((option) => {',
          '    option.last = user.id;',
          '  });',
        ),
        how: 'a copy `concat` makes of literals',
      },
    ])('registers a shell of a tree whose root writes into $how', async ({ called }) => {
      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it.each([
      {
        called: lines(
          'async function wrap(_value: unknown) { return { then: undefined }; }',
          `  (await Promise.resolve(viewer as ${TARGET}).then()).last = user.id;`,
          '  void wrap;',
        ),
        how: 'what a promise’s own `then` passes on',
      },
      {
        called: lines(
          `const entry = (await Promise.allSettled([Promise.resolve(viewer as ${TARGET})]))[0]!;`,
          `  ((entry as unknown as { value: ${TARGET} }).value).last = user.id;`,
        ),
        how: 'what a settled `value` holds',
      },
      {
        called: lines(
          `const entry = (await Promise.allSettled([Promise.reject(viewer as ${TARGET})]))[0]!;`,
          `  ((entry as unknown as { reason: ${TARGET} }).reason).last = user.id;`,
        ),
        how: 'what a settled `reason` holds',
      },
      {
        called: lines(
          `const options = [{ last: '' } as ${TARGET}].concat(viewer as ${TARGET});`,
          '  options.forEach((option) => {',
          '    option.last = user.id;',
          '  });',
        ),
        how: 'a copy `concat` makes of a name',
      },
      {
        called: lines(
          `const options = [{ inner: viewer as ${TARGET} }].concat([]);`,
          '  options.forEach((option) => {',
          '    option.inner.last = user.id;',
          '  });',
        ),
        how: 'a member of a copy `concat` makes',
      },
      {
        called: lines(
          `const entry = (await Promise.allSettled(new Set([{ last: '' } as ${TARGET}, viewer as ${TARGET}])))[1]!;`,
          `  ((entry as unknown as { value: ${TARGET} }).value).last = user.id;`,
        ),
        how: 'the second a set hands `allSettled`',
      },
    ])('registers none of a tree whose root writes its value through $how', async ({ called }) => {
      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({ shell: undefined });
    });

    // An ordinary guard's own error, caught to write its message and thrown again, keeps the
    // shell: by a `.catch` of the guard's promise, and by a `try` around the guard, in the root and
    // in a helper the root calls. The analyses the closed rules replaced refused the two `try`
    // forms, as known limits of theirs. The rules read no thrown value and follow no call: what a
    // `catch` holds of the guard's call is no name a module holds.
    const TEAM_HUB = 'components/team-hub.reactive.tsx';

    /** The team hub's guard, which the rows of a `catch` of the guard's own replace. */
    const GUARD = '  await requireProjectAccess(user, projectId);';

    /** The team hub's guard, what it throws caught, its message written, and thrown again. */
    const CAUGHT_GUARD = lines(
      '  try {',
      '    await requireProjectAccess(user, projectId);',
      '  } catch (error) {',
      "    (error as Error).message = 'denied';",
      '    throw error;',
      '  }',
    ).trimEnd();

    it('registers a shell of a tree whose root writes into what a `.catch` of its guard is handed', async () => {
      const caught = lines(
        '  await requireProjectAccess(user, projectId).catch((error: Error) => {',
        "    error.message = 'denied';",
        '    throw error;',
        '  });',
      ).trimEnd();
      const root = edited(await source(TEAM_HUB), [[GUARD, caught]]);

      await expect(teamHubOf({ [TEAM_HUB]: root })).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root writes into what a `catch` around its guard holds', async () => {
      const root = edited(await source(TEAM_HUB), [[GUARD, CAUGHT_GUARD]]);

      await expect(teamHubOf({ [TEAM_HUB]: root })).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    it('registers a shell of a tree whose root calls a helper that writes into what a `catch` around the guard holds', async () => {
      const put = lines(
        "import type { User } from '@/auth';",
        "import { requireProjectAccess } from '@/permissions';",
        'export async function guarded(user: User, projectId: string): Promise<void> {',
        CAUGHT_GUARD,
        '}',
      );
      const called = 'await helpers.guarded(user, projectId);';

      await expect(helpedBy(called, put)).resolves.toMatchObject({
        shell: SHELL,
        unshelled: undefined,
      });
    });

    // A known limit (the package's AGENTS.md): a `.catch` of a `then` that answers a value the
    // tree reaches. The closed rules read what a promise's `catch` is called of as written by the
    // function it is handed, and a `then`'s promise as what its function answers, fail closed,
    // though a `catch` is handed a rejection alone: the write is read as `viewer`'s.
    it('registers none of a tree whose root writes into what `catch` is handed of a `then` answering the value, a known limit', async () => {
      const called = lines(
        'void Promise.resolve()',
        `    .then(() => viewer as ${TARGET})`,
        `    .catch((target: ${TARGET}) => {`,
        '      target.last = user.id;',
        '    });',
      );

      await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
        shell: undefined,
        unshelled:
          "`components/hub-contents` reaches `viewer` of `viewer-store.ts`, which `components/team-hub.reactive.tsx` writes between calls: what runs for one viewer leaves there what another's reads",
      });
    });

    // A known limit (the package's AGENTS.md): a write into a value the tree reaches where it is
    // caught, thrown by a function, keeps the shell, by a promise's `.catch` and by a `catch`
    // clause alike. The rules read no thrown value and follow no call: what a `catch` holds of a
    // call of the application's is no name a module holds.
    const THROWS = [
      'function inner(): never { throw viewer; }',
      '  async function load(): Promise<void> { inner(); }',
    ] as const;

    it.each([
      {
        called: lines(
          ...THROWS,
          `  void load().catch((error: ${TARGET}) => {`,
          '    error.last = user.id;',
          '  });',
        ),
        how: 'a promise’s `.catch`',
      },
      {
        called: lines(
          ...THROWS,
          `  try { await load(); } catch (error) { (error as ${TARGET}).last = user.id; }`,
        ),
        how: 'a `catch` clause',
      },
    ])(
      'registers a shell of a tree whose root writes into a value a function throws, caught by $how, a known limit',
      async ({ called }) => {
        await expect(helpedBy(called, NOTHING)).resolves.toMatchObject({
          shell: SHELL,
          unshelled: undefined,
        });
      },
    );
  },
);
