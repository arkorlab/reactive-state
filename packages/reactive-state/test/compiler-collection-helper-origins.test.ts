import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  type Node,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { untracedArguments } from '../src/compiler/write-untraced-arguments.ts';

describe('collection writes through a source helper', () => {
  it.each([
    {
      what: 'a captured value',
      helper: 'function populate(list: string[]) { list.push(original); }',
      calls: 'populate(items);',
    },
    {
      what: 'a captured value written by a local member helper',
      helper: 'const tools = { populate(list: string[]) { list.push(original); } };',
      calls: 'tools.populate(items);',
    },
    {
      what: 'the correct member helper actual across distinct collections',
      helper: `const tools = { helpers: { populate(list: string[], payload: string) { list.push(payload); } } };`,
      calls: `const key = 'populate';
        tools.helpers[key](items, original); tools.helpers[key](sibling, separate);`,
    },
    {
      what: 'a source class static member helper',
      helper: 'class Tools { static populate(list: string[]) { list.push(original); } }',
      calls: 'Tools.populate(items);',
    },
    {
      what: 'a source member helper on a newly constructed instance',
      helper: 'class Tools { populate(list: string[], payload: string) { list.push(payload); } }',
      calls: 'new Tools().populate(items, original); new Tools().populate(sibling, separate);',
    },
    {
      what: 'an inherited helper on an unchanged local instance alias',
      helper: `class Base { populate(list: string[], payload: string) { list.push(payload); } }
        class Tools extends Base {} const tools = new Tools();`,
      calls: 'tools.populate(items, original);',
    },
    {
      what: 'the selected own method on an instance beside a storing prototype method',
      helper: `class Base { populate(list: string[], payload: string) { list.push(payload); } }
        class Tools extends Base { populate = (list: string[]) => list.push('fixed'); }`,
      calls: 'new Tools().populate(items, original);',
      retained: ["'fixed'"],
      absent: ['original'],
    },
    {
      what: 'the selected member beside an unused collection helper',
      helper: `const tools = {
         populate(list: string[]) { list.push(original); },
         leave(list: string[]) { return list.length; },
       };`,
      calls: 'tools.leave(items); tools.populate(sibling);',
      retained: [],
      absent: ['original'],
    },
    {
      what: 'the last own method after a copied helper',
      helper: `const defaults = { populate(list: string[]) { list.push(original); } };
        const tools = { ...defaults, populate(list: string[]) { list.push('fixed'); } };`,
      calls: 'tools.populate(items);',
      retained: ["'fixed'"],
      absent: ['original'],
    },
    {
      what: 'the last copied method after a fixed helper',
      helper: `const overrides = { populate(list: string[]) { list.push('fixed'); } };
        const tools = { populate(list: string[]) { list.push(original); }, ...overrides };`,
      calls: 'tools.populate(items);',
      retained: ["'fixed'"],
      absent: ['original'],
    },
    {
      what: 'a written helper before a later unread spread',
      helper: `declare function readTools(): { populate?: (list: string[]) => void };
        const tools = { populate(list: string[]) { list.push(original); }, ...readTools() };`,
      calls: 'tools.populate(items);',
    },
    {
      what: 'both possible helpers when a later key is unknown',
      helper: `const key = choose ? 'populate' : 'other';
        const tools = {
          populate(list: string[]) { list.push(original); },
          [key](list: string[]) { list.push('alternate'); },
        };`,
      calls: 'tools.populate(items);',
      also: ["'alternate'"],
    },
    {
      what: 'only the holder named by a nested constant key',
      helper: `const tools = {
          quiet: { run(list: string[]) { list.push('fixed'); } },
          storing: { run(list: string[]) { list.push(original); } },
        };
        const key = 'quiet';`,
      calls: 'tools[key].run(items);',
      retained: ["'fixed'"],
      absent: ['original'],
    },
    {
      what: 'the possible holders of an unread nested key',
      helper: `const tools = {
          quiet: { run(list: string[]) { list.push('fixed'); } },
          storing: { run(list: string[]) { list.push(original); } },
        };
        const key = choose ? 'quiet' : 'storing';`,
      calls: 'tools[key].run(items);',
      also: ["'fixed'"],
    },
    {
      what: 'an actual on this collection’s call frame',
      helper: 'function populate(list: string[], payload: string) { list.push(payload); }',
      calls: 'populate(items, original); populate(sibling, separate);',
    },
    {
      what: 'a captured value through helper call',
      helper: 'function populate(list: string[]) { list.push(original); }',
      calls: 'populate.call(sibling, items);',
    },
    {
      what: 'a captured value through a bound source helper alias',
      helper: 'function populate(list: string[]) { list.push(original); }',
      calls: 'const run = populate.bind(null); const alias = run; alias(items);',
    },
    {
      what: 'a collection and payload captured before invoking the bound helper',
      helper: 'function populate(list: string[], payload: string) { list.push(payload); }',
      calls: 'const run = populate.bind(null, items, original); run();',
    },
    {
      what: 'sequential captures followed by the remaining bound source argument',
      helper:
        'const populate = (list: string[], keep: string, payload: string) => list.push(keep);',
      calls:
        'const first = populate.bind(null, items); const run = first.bind(sibling, original); run(separate);',
    },
    {
      what: 'a bound source helper called through a native apply wrapper',
      helper: 'function populate(list: string[], payload: string) { list.push(payload); }',
      calls: 'const run = populate.bind(null, items); run.apply(sibling, [original]);',
    },
    {
      what: 'a fixed receiver before an unresolved captured spread retains later payloads',
      helper: 'function populate(list: string[], payload: string) { list.push(payload); }',
      calls: 'const run = populate.bind(null, items, ...entries); run(original);',
    },
    {
      what: 'an own binder must not invoke the original local helper',
      helper: 'function populate(list: string[]) { list.push(original); }',
      calls: 'populate.bind = () => () => {}; const run = populate.bind(null); run(items);',
      retained: [],
      absent: ['original'],
    },
    {
      what: 'an unchanged binder on a source member helper',
      helper: 'const tools = { populate(list: string[]) { list.push(original); } };',
      calls: 'const run = tools.populate.bind(null, items); run();',
    },
    {
      what: 'an inline allocation with a bound collection helper',
      helper: 'class Tools { populate(list: string[]) { list.push(original); } }',
      calls: 'const run = new Tools().populate.bind(null, items); run();',
    },
    {
      what: 'an inline allocation with an inherited bound helper',
      helper: `class Base { populate(list: string[], value: string) { list.push(value); } }
        class Tools extends Base {}`,
      calls: 'new Tools().populate.bind(null, items)(original);',
    },
    {
      what: 'an inline allocation whose initializer replaces an own method binder',
      helper: `class Tools {
        constructor() { this.populate.bind = () => () => {}; }
        populate(list: string[]) { list.push(original); }
      }`,
      calls: 'new Tools().populate.bind(null, items)();',
      retained: [],
      absent: ['original'],
    },
    {
      what: 'an inline allocation whose prototype method has a replacement binder',
      helper: 'class Tools { populate(list: string[]) { list.push(original); } }',
      calls: `Object.defineProperty(Tools.prototype.populate, 'bind', { value: () => () => {} });
        new Tools().populate.bind(null, items)();`,
      retained: [],
      absent: ['original'],
    },
    {
      what: 'a bound static source helper with an unchanged binder',
      helper: 'class Tools { static populate(list: string[]) { list.push(original); } }',
      calls: 'Tools.populate.bind(null, items)();',
    },
    {
      what: 'a bound static source helper with a replacement binder',
      helper: 'class Tools { static populate(list: string[]) { list.push(original); } }',
      calls: 'Tools.populate.bind = () => () => {}; Tools.populate.bind(null, items)();',
      retained: [],
      absent: ['original'],
    },
    {
      what: 'a replacement binder on a source member helper',
      helper: 'const tools = { populate(list: string[]) { list.push(original); } };',
      calls: 'tools.populate.bind = () => () => {}; tools.populate.bind(null, items)();',
      retained: [],
      absent: ['original'],
    },
    {
      what: 'an own member binder replaced through another name for its holder',
      helper: 'const tools = { populate(list: string[]) { list.push(original); } };',
      calls: `const other = tools;
        Object.defineProperty(other.populate, 'bind', { value: () => () => {} });
        const run = tools.populate['bind'](null, items); run();`,
      retained: [],
      absent: ['original'],
    },
    {
      what: 'an alias retains the replacement binder already installed on its source member',
      helper: 'const tools = { populate(list: string[]) { list.push(original); } };',
      calls: `tools.populate.bind = () => () => {};
        const populate = tools.populate; populate.bind(null, items)();`,
      retained: [],
      absent: ['original'],
    },
    {
      what: 'a replacement binder on an unrelated member does not obscure the selected helper',
      helper: `const tools = { populate(list: string[]) { list.push(original); }, other() {} };`,
      calls: 'tools.other.bind = () => () => {}; tools.populate.bind(null, items)();',
    },
    {
      what: 'positional values through helper apply',
      helper: 'function populate(list: string[], payload: string) { list.push(payload); }',
      calls: 'populate.apply(null, [items, original]); populate.apply(null, [sibling, separate]);',
    },
    {
      what: 'applied helper arguments through a lexical Reflect wrapper',
      helper: 'function populate(list: string[], payload: string) { list.push(payload); }',
      calls: 'Reflect.apply(populate, sibling, [items, original]);',
    },
    {
      what: 'a fixed helper receiver before a forwarded unknown payload spread',
      helper: 'function populate(list: string[], payload: string) { list.push(payload); }',
      calls: 'populate.call(null, items, ...entries, original);',
    },
    {
      what: 'a source-owned call member keeps its ordinary positions',
      helper: `const tool = { call(list: string[], payload: string) { list.push(payload); } };`,
      calls: 'tool.call(items, original); tool.call(sibling, separate);',
    },
    {
      what: 'the explicit wrapper receiver is never a helper argument',
      helper: 'function populate(list: string[], payload: string) { list.push(payload); }',
      calls: 'populate.call(items, sibling, original);',
      retained: [],
      absent: ['original'],
    },
    {
      what: 'only original container writes when a clone is mutated',
      helper: '',
      calls: 'const copy = structuredClone(items); Array.prototype.push.call(copy, original);',
      retained: [],
      absent: ['original'],
    },
    {
      what: 'only original container writes for an inline cloned receiver',
      helper: '',
      calls: 'Array.prototype.push.call(structuredClone(items), original);',
      retained: [],
      absent: ['original'],
    },
    {
      what: 'the possible shared branch beside a cloned branch',
      helper: '',
      calls:
        'const to = choose ? structuredClone(sibling) : items; Array.prototype.push.call(to, original);',
    },
    {
      what: 'only original container writes through a conditional clone',
      helper: '',
      calls:
        'const to = choose ? structuredClone(items) : sibling; Array.prototype.push.call(to, original);',
      retained: [],
      absent: ['original'],
    },
    {
      what: 'an actual relayed through two helpers',
      helper: `function store(list: string[], payload: string) { list.push(payload); }
               function populate(list: string[], payload: string) { store(list, payload); }`,
      calls: 'populate(items, original); populate(sibling, separate);',
    },
    {
      what: 'a default when the payload is omitted',
      helper: 'function populate(list: string[], payload = original) { list.push(payload); }',
      calls: 'populate(items); populate(sibling, separate);',
    },
    {
      what: 'an earlier formal read in the payload default',
      helper: `function populate(list: string[], label: string, payload = label) {
        list.push(payload);
      }`,
      calls: 'populate(items, original); populate(sibling, separate);',
    },
    {
      what: 'a default when the actual is explicitly undefined',
      helper: 'function populate(list: string[], payload = original) { list.push(payload); }',
      calls: 'populate(items, undefined); populate(sibling, separate);',
    },
    {
      what: 'a default that remains possible for an opaque actual',
      helper: `declare function nextLabel(): string | undefined;
               function populate(list: string[], payload = original) { list.push(payload); }`,
      calls: 'populate(items, nextLabel()); populate(sibling, separate);',
      also: ['nextLabel()'],
    },
    {
      what: 'the defined actual while ignoring the inactive payload default',
      helper: 'function populate(list: string[], payload = separate) { list.push(payload); }',
      calls: "populate(items, 'always'); populate(sibling);",
      retained: ["'always'"],
    },
    {
      what: 'a spread and the possible later argument at a still-unknown payload slot',
      helper: `function populate(list: string[], payload: string, ...later: string[]) {
        list.push(payload);
      }`,
      calls: `const additions: [string] | [] = choose ? [original] : [];
              populate(items, ...additions, 'fallback'); populate(sibling, separate);`,
      also: ['additions', "'fallback'"],
    },
    {
      what: 'only the selected payload from a fully resolved spread',
      helper: `function populate(list: string[], payload: string, ...later: string[]) {
        list.push(payload);
      }`,
      calls: 'populate(items, ...[original, separate] as const); populate(sibling, separate);',
    },
    {
      what: 'the fixed argument ahead of an unread unrelated spread',
      helper: `function populate(list: string[], payload: string, ...later: string[]) {
        list.push(payload);
      }`,
      calls: `const additions = choose ? [separate] : [];
              populate(items, original, ...additions); populate(sibling, separate);`,
      absent: ['additions'],
    },
    {
      what: 'an argument passed through a local alias and retained by a second invocation',
      helper: `const store = (list: string[], payload: string) => { list.push(payload); };
               const populate = (list: string[], payload: string) => { store(list, payload); };`,
      calls: `const alias = items;
              populate(alias, original); populate(items, 'earlier'); populate(sibling, separate);`,
      also: ["'earlier'"],
    },
    {
      what: 'a forwarded value of a helper with a recursive branch',
      helper: `function populate(list: string[], payload: string, fallback: string, again: boolean) {
        if (again) populate(list, fallback, payload, false);
        else list.push(payload);
      }`,
      calls:
        "populate(items, 'draft', original, true); populate(sibling, separate, separate, true);",
    },
    {
      what: 'only the invocation that writes, beside a generator that was created but never run',
      helper: `function populate(list: string[]) { list.push(original); }
               function* later(list: string[]) { list.push(separate); yield 1; }`,
      calls: 'populate(items); later(items);',
    },
  ])('retains $what', ({ helper, calls, also = [], retained = ['original'], absent = [] }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      `function render(original: string, separate: string, choose: boolean, read: (list: string[]) => string) {
        ${helper}
        const items: string[] = [];
        const sibling: string[] = [];
        ${calls}
        read(items);
      }`,
    );
    const render = parsed.sourceFile.statements[0];
    assert(render !== undefined && isFunctionDeclaration(render));
    const statement = render.body?.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );

    const texts = untracedArguments(statement.expression, false).values.map(({ value }) =>
      value.getText(),
    );

    expect(texts).toStrictEqual(expect.arrayContaining([...retained, ...also]));
    expect(texts.filter((value) => value === 'separate' || absent.includes(value))).toStrictEqual(
      [],
    );
  });
});

describe('collection helper traversal across repeated forwarding', () => {
  it('bounds repeated helper visits while retaining written and captured payloads', () => {
    const depth = 7;
    const helpers = Array.from({ length: depth }, (_, offset) => {
      const index = offset + 1;
      const next = `step${offset}(list, payload);`;
      const body =
        index % 2 === 0 ? `${next} ${next}` : `if (flag) { ${next} } else { 0; ${next} }`;
      return `function step${index}(list: string[], payload: string) { ${body} }`;
    });
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      `function render(flag: boolean, original: string, captured: string, separate: string) {
        function step0(list: string[], payload: string) { list.push(payload, captured); }
        ${helpers.join('\n')}
        const items: string[] = [];
        const sibling: string[] = [];
        step${depth}(items, original);
        step${depth}(sibling, separate);
        read(items);
      }`,
    );
    const values = helperOrigins(parsed.sourceFile.statements[0]);

    expect(values).toStrictEqual(expect.arrayContaining(['original', 'captured']));
    expect(values).not.toContain('separate');
    expect(values.filter((value) => value === 'payload').length).toBeLessThan(16 * depth);
  });

  it('retains distinct actuals and defaults outside one formal’s exact frames', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'labels.ts',
      `function render(earliest: string, fallback: string, separate: string) {
        function populate(list: string[], payload = fallback) { list.push(payload); }
        const items: string[] = [];
        const sibling: string[] = [];
        const spread = ['spread payload'] as const;
        populate(items, earliest);
        populate(items, ...spread);
        populate(items);
        populate(items, 'first'); populate(items, 'second'); populate(items, 'third');
        populate(items, 'fourth'); populate(items, 'fifth'); populate(items, 'last');
        populate(sibling, separate);
        read(items);
      }`,
    );
    const values = helperOrigins(parsed.sourceFile.statements[0]);

    expect(values).toStrictEqual(
      expect.arrayContaining(['earliest', 'fallback', "'spread payload'", "'first'", "'last'"]),
    );
    expect(values).not.toContain('separate');
  });
});

/** Values the final invocation in the fixture's function could read from its collection. */
function helperOrigins(node: Node | undefined): readonly string[] {
  assert(node !== undefined && isFunctionDeclaration(node));
  const statement = node.body?.statements.at(-1);
  assert(
    statement !== undefined &&
      isExpressionStatement(statement) &&
      isCallExpression(statement.expression),
  );
  return untracedArguments(statement.expression, false).values.map(({ value }) => value.getText());
}
