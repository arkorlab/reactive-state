import {
  type Node,
  isCallExpression,
  isClassDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { accessorClassRoots } from '../src/compiler/array-accessor-classes.ts';
import { accessorHelperDefaults } from '../src/compiler/array-accessor-defaults.ts';
import { accessorExecutions } from '../src/compiler/array-accessor-execution.ts';
import {
  seenBoundUse,
  seenContainerUse,
  seenStored,
  type Followed,
} from '../src/compiler/event-resolver-holders.ts';
import {
  eventSubclassConstructor,
  quietEventSubclassRead,
} from '../src/compiler/event-subclass-clock.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/** Look up a written fixture expression in its original source tree. */
function lastNode(root: Node, text: string): Node {
  let found: Node | undefined;
  const visit = (node: Node): void => {
    if (node.getText() === text) found = node;
    node.forEachChild(visit);
  };
  visit(root);
  assert(found !== undefined);
  return found;
}

function followed(): Followed {
  return { aliases: new Set(), bounds: new Set(), containers: new Set(), leaves: false };
}

describe('class definition and helper defaults', () => {
  it.each([
    { setup: 'function tag() { install(); } tag``;', expected: ['install'], complete: true },
    { setup: 'function run() { try { return; } finally {} skipped(); } run();', expected: [] },
    { setup: 'function run() { try { return; } catch {} skipped(); } run();', expected: [] },
    {
      setup: 'function run() { try { throw 1; } catch {} finally {} install(); } run();',
      expected: ['install'],
      complete: true,
    },
    { setup: 'function run() { try { throw 1; } finally {} skipped(); } run();', expected: [] },
    { setup: 'function run() { try {} finally { return; } skipped(); } run();', expected: [] },
    {
      setup: 'function run() { try { if (flag) return; } finally {} install(); } run();',
      expected: ['install'],
      complete: false,
    },
    {
      setup: 'function run() { try { mayThrow(); return; } catch {} install(); } run();',
      expected: ['install'],
      complete: false,
    },
    {
      setup: 'function run() { try { return; } finally { install(); } } run();',
      expected: ['install'],
      complete: true,
    },
    { setup: 'const target = null; target?.(skipped());', expected: [] },
    { setup: 'target?.(install());', expected: ['install'], complete: false },
    { setup: 'target?.send(install());', expected: ['install'], complete: false },
    { setup: 'target?.[install()];', expected: ['install'], complete: false },
    { setup: 'const target = null; target?.send(skipped());', expected: [] },
    { setup: 'target(install());', expected: ['install'], complete: true },
    { setup: '(target?.send)(install());', expected: ['install'], complete: true },
    { setup: 'install()?.();', expected: ['install'], complete: true },
    {
      setup: 'function tag() { install(); } function run() { if (flag) return; tag``; } run();',
      expected: ['install'],
      complete: false,
    },
    {
      setup:
        'function tag() { install(); } function run() { if (flag) return; else return; tag``; } run();',
      expected: [],
    },
    {
      setup: 'function tag() { install(); } null ?? tag``;',
      expected: ['install'],
      complete: true,
    },
    { setup: 'function tag() { install(); } 0 ?? tag``;', expected: [] },
    { setup: 'function tag() { install(); } while (false) tag``;', expected: [] },
    {
      setup: 'const tag = () => install(); const alias = tag; alias`text`;',
      expected: ['install'],
    },
    { setup: 'const box = { tag() { install(); } }; box.tag``;', expected: ['install'] },
    {
      setup: 'function tag(strings = skipped(), item = install()) {} tag``;',
      expected: ['install'],
    },
    { setup: `function tag(strings, item = skipped()) {} tag\`\${1}\`;`, expected: [] },
    {
      setup: 'function* tag(strings, item = install()) { skipped(); } tag``;',
      expected: ['install'],
    },
    { setup: 'async function tag() { install(); } tag``;', expected: ['install'], complete: false },
    {
      setup: 'function tag() { install(); } if (flag) tag``;',
      expected: ['install'],
      complete: false,
    },
    {
      setup: 'function tag() { install(); } if (true) tag``;',
      expected: ['install'],
      complete: true,
    },
    {
      setup: 'function tag() { install(); } if (flag) {} else tag``;',
      expected: ['install'],
      complete: false,
    },
    {
      setup: 'function tag() { install(); } flag ? tag`` : 0;',
      expected: ['install'],
      complete: false,
    },
    {
      setup: 'function tag() { install(); } flag && tag``;',
      expected: ['install'],
      complete: false,
    },
    { setup: 'function tag() { install(); } false && tag``;', expected: [] },
    {
      setup: 'function tag() { install(); } for (const item of items) tag``;',
      expected: ['install'],
      complete: false,
    },
    {
      setup: 'function tag() { install(); } function run() { tag``; } if (flag) run();',
      expected: ['install'],
      complete: false,
    },
    {
      setup: 'function tag() { install(); } const other = () => {}; (flag ? tag : other)``;',
      expected: ['install'],
      complete: false,
    },
    { setup: 'function tag() { skipped(); } if (false) tag``;', expected: [] },
    { setup: 'function tag() { skipped(); } const reference = tag;', expected: [] },
    { setup: `const tag = () => {}; tag\`\${install()}\`;`, expected: ['install'] },
  ])('collects calls executed by a template tag in $setup', ({ setup, expected, complete }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'tag-execution.ts',
      `${setup} dispatch(); late\`\`; function late() { skipped(); }`,
    );
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);
    const calls = Array.from(reached, ([call, execution]) => {
      const name = call.expression.getText();
      return { name, complete: execution.complete };
    }).filter(({ name }) => name === 'install' || name === 'skipped');

    expect(calls.map(({ name }) => name)).toStrictEqual(expected);
    expect(calls.every((call) => complete === undefined || call.complete === complete)).toBe(true);
  });

  it.each([
    {
      binding: '[x = install()] = skipped()',
      segments: [String.raw`\unicode`],
      expected: ['install'],
    },
    { binding: '[x = skipped()]', segments: [String.raw`\u0061`], expected: [] },
    { binding: '[x = skipped()]', segments: [String.raw`\\unicode`], expected: [] },
    {
      binding: '[a = skipped(), b = install(), c = skipped()]',
      segments: ['ok', String.raw`\xZ`, 'tail'],
      expected: ['install'],
    },
    {
      binding: '[a = install(), ...[b = skipped(), c = install()]]',
      segments: [String.raw`\unicode`, 'ok', String.raw`\8`],
      expected: ['install', 'install'],
    },
    {
      binding: '{ raw: [x = skipped()] = skipped() }',
      segments: [String.raw`\unicode`],
      expected: [],
    },
  ])(
    'selects tagged string defaults for $binding with $segments',
    ({ binding, segments, expected }) => {
      using api = openTypeScript();
      const source = segments.join(`\${1}`);
      const tag = `tag\`${source}\``;
      using parsed = parseModule(
        api,
        'cooked.ts',
        `function tag(${binding}) {} ${tag}; dispatch();`,
      );
      const point = lastNode(parsed.sourceFile, 'dispatch()');
      const calls = [...accessorExecutions(parsed.sourceFile, point, parsed.sourceFile).keys()]
        .map((call) => call.expression.getText())
        .filter((name) => name === 'install' || name === 'skipped');

      expect(calls).toStrictEqual(expected);
    },
  );

  it('visits keys before static work and keeps blocks and fields in execution order', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'classes.ts',
      'class Box extends Base { static a = first(); static { middle(); } static [key()] = last(); }',
    );
    const box = parsed.sourceFile.statements[0];
    assert(box !== undefined && isClassDeclaration(box));

    expect(accessorClassRoots(box, Infinity).map(({ owner }) => owner.getText())).toStrictEqual([
      'Base',
      '[key()]',
      'first()',
      '{ middle(); }',
      'last()',
    ]);
  });

  it.each(['+1', '-1'])('skips a default when the caller supplies %s', (argument) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'default.ts',
      `function read(x = install()) {} read(${argument});`,
    );
    const fn = parsed.sourceFile.statements[0];
    const call = lastNode(parsed.sourceFile, `read(${argument})`);
    assert(fn !== undefined && isFunctionDeclaration(fn) && isCallExpression(call));

    expect(accessorHelperDefaults(call, fn, false)).toStrictEqual([]);
  });

  it.each([
    { call: 'new Box(...args)', runsDefault: true },
    { call: 'Reflect.construct(Box, args)', runsDefault: true },
    { call: 'new Box()', runsDefault: false },
    { call: 'Reflect.construct(Box, [])', runsDefault: false },
    { call: 'new Box({})', runsDefault: true },
    { call: 'new Box({ value: "present" })', runsDefault: false },
  ])('collects possible constructor defaults in $call', ({ call, runsDefault }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'construction.ts',
      `class Box { constructor({ value = install() }: { value?: string }) {} }
       declare const args: ConstructorParameters<typeof Box>;
       ${call}; dispatch();`,
    );
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);
    const names = Array.from(reached.keys(), (invocation) => invocation.expression.getText());

    expect(names.includes('install')).toBe(runsDefault);
  });

  it.each([
    { call: 'new Box({ value: "set" }, ...args)', expected: ['later'] },
    { call: 'new Box(...[{ value: "set" }], ...args)', expected: ['later'] },
    { call: 'Reflect.construct(Box, [{ value: "set" }, ...args])', expected: ['later'] },
    { call: 'new Box(...exposed, ...args)', expected: ['install', 'later'] },
    { call: 'new Box(undefined, ...args)', expected: [] },
    { call: 'new Rest({ value: "set" }, ...args)', expected: ['later'] },
    { call: 'new Box(changed, ...args)', expected: ['install', 'later'] },
    { call: 'new Box(pending, "set", (delete pending.value, "set"))', expected: ['install'] },
    { call: 'new Rest(changed, ...args)', expected: ['install', 'later'] },
    { call: 'new Box({ value: "set" }, supplied, ...args)', expected: [] },
  ])('uses fixed constructor inputs before a possible suffix in $call', ({ call, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'construction.ts',
      `type Value = { value?: string };
       class Box { constructor({ value = install() }: Value, tail = later(), ...rest: string[]) {} }
       class Rest { constructor(...[{ value = install() } = {}, tail = later()]: [Value?, string?]) {} }
       declare const args: ConstructorParameters<typeof Box>;
       const exposed = [{ value: 'set' }];
       exposed.length = 0;
       const changed: Value = { value: 'set' };
       delete changed.value;
       const pending: Value = { value: 'set' };
       const supplied = 'set';
       ${call}; dispatch();`,
    );
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);
    const names = Array.from(reached.keys(), (invocation) => invocation.expression.getText());

    const defaults = names
      .filter((name) => name === 'install' || name === 'later')
      .toSorted((left, right) => left.localeCompare(right));

    expect(defaults).toStrictEqual(expected);
  });
});

describe('completion of reached helper calls', () => {
  it.each([
    {
      what: 'an ordinary choice between two source functions',
      setup:
        'function run() { install(); } function noop() {} const pick = flag ? run : noop; pick();',
      expected: [['install', false]],
    },
    {
      what: 'an ordinary choice with only one visible source function',
      setup: 'function run() { install(); } const pick = flag ? run : supplied; pick();',
      expected: [['install', false]],
    },
    {
      what: 'a literal argument on an uncertain ordinary target',
      setup:
        'function run(x = fallback()) { install(); } const pick = flag ? run : other; pick(1);',
      expected: [['install', false]],
    },
    {
      what: 'an omitted argument on an uncertain ordinary target',
      setup: 'function run(x = fallback()) { install(); } const pick = flag ? run : other; pick();',
      expected: [
        ['fallback', false],
        ['install', false],
      ],
    },
    {
      what: 'an ordinary call to a rebound declaration',
      setup: 'function run() { install(); } run = supplied; run();',
      expected: [['install', false]],
    },
    {
      what: 'a write to an unrelated shadowed declaration',
      setup:
        'function run() { install(); } function other() { function run() {} run = supplied; } run();',
      expected: [['install', true]],
    },
    {
      what: 'a tracked conditional execution site',
      setup: 'function run() { install(); } if (flag) run();',
      expected: [['install', false]],
    },
    {
      what: 'a constant alias and an unconditional branch',
      setup: 'function run() { install(); } const pick = run; if (true) pick(); else skipped();',
      expected: [['install', true]],
    },
    {
      what: 'a direct literal receiver method',
      setup: 'const box = { run() { install(); } }; box.run();',
      expected: [['install', true]],
    },
    {
      what: 'a method captured from a fresh object',
      setup: 'const { run } = { run() { install(); } }; run();',
      expected: [['install', true]],
    },
    {
      what: 'a renamed nested capture followed through an alias',
      setup:
        'const { api: { run: start } } = { api: { run() { install(); } } }; const alias = start; alias();',
      expected: [['install', true]],
    },
    {
      what: 'a fixed tuple capture used as a tag',
      setup: 'const [, run] = [0, () => install()]; run``;',
      expected: [['install', true]],
    },
    {
      what: 'a capture that shadows a same-named function',
      setup: 'function run() { skipped(); } { const { run } = { run() { install(); } }; run(); }',
      expected: [['install', true]],
    },
    {
      what: 'what an unchanged named literal holds at capture',
      setup: 'const box = { run() { install(); } }; const { run } = box; run();',
      expected: [['install', true]],
    },
    {
      what: 'a write after capture that cannot replace the captured function',
      setup:
        'const box = { run() { install(); } }; const { run } = box; box.run = supplied; run();',
      expected: [['install', true]],
    },
    {
      what: 'a source member rewritten before capture through an alias',
      setup:
        'const box = { run() { install(); } }; const alias = box; alias.run = supplied; const { run } = box; run();',
      expected: [['install', false]],
    },
    {
      what: 'a deferred call on a rewritten captured container',
      setup:
        'const { box } = { box: { run() { install(); } } }; function use() { box.run(); } box.run = supplied; use();',
      expected: [['install', false]],
    },
    {
      what: 'a callable held in a mutable destructured binding',
      setup: 'let { run } = { run() { install(); } }; run = supplied; run();',
      expected: [['install', false]],
    },
    {
      what: 'a capture from an unresolved spread',
      setup: 'const { run } = { run() { install(); }, ...fields }; run();',
      expected: [['install', false]],
    },
    {
      what: 'a capture from alternative source holders',
      setup: 'const { run } = flag ? { run() { install(); } } : supplied; run();',
      expected: [['install', false]],
    },
    {
      what: 'an earlier binding default that can change a named source',
      setup:
        'const box = { run() { install(); } }; const { missing = update(box), run } = box; run();',
      expected: [['install', false]],
    },
    {
      what: 'a proved own value with a written default',
      setup: 'const { run = () => fallback() } = { run() { install(); } }; run();',
      expected: [
        ['fallback', false],
        ['install', true],
      ],
    },
    {
      what: 'a conditional break skips part of a do body',
      setup: 'do { if (stop) break; install(); } while (false); fallback();',
      expected: [
        ['fallback', true],
        ['install', false],
      ],
    },
    {
      what: 'a definite break skips the do test and remaining body',
      setup: 'do { break; skipped(); } while (skipped()); install();',
      expected: [['install', true]],
    },
    {
      what: 'a conditional break can skip the do test',
      setup: 'do { if (stop) break; } while (fallback()); install();',
      expected: [
        ['fallback', false],
        ['install', true],
      ],
    },
    {
      what: 'a conditional continue can skip the body but reaches the do test',
      setup: 'do { if (skip) continue; install(); } while (fallback());',
      expected: [
        ['fallback', true],
        ['install', false],
      ],
    },
    {
      what: 'a known while condition still respects an early break',
      setup: 'while (true) { if (stop) break; install(); break; } fallback();',
      expected: [
        ['fallback', true],
        ['install', false],
      ],
    },
    {
      what: 'an optional for-of body does not make the following statement optional',
      setup: 'for (const each of items) { if (skip) continue; install(); } fallback();',
      expected: [
        ['fallback', true],
        ['install', false],
      ],
    },
    {
      what: 'a switch break leaves the enclosing loop body running',
      setup:
        'do { switch (mode) { case 0: break; skipped(); default: break; } install(); } while (false);',
      expected: [['install', true]],
    },
    {
      what: 'a continue through a switch can skip the enclosing loop body',
      setup: 'do { switch (mode) { case 0: continue; default: break; } install(); } while (false);',
      expected: [['install', false]],
    },
    {
      what: 'a matching label consumes a break after its own statement',
      setup: 'outer: { if (stop) break outer; install(); } fallback();',
      expected: [
        ['fallback', true],
        ['install', false],
      ],
    },
    {
      what: 'a labeled continue skips the remaining outer loop body',
      setup:
        'outer: do { do { if (skip) continue outer; } while (false); install(); } while (fallback());',
      expected: [
        ['fallback', true],
        ['install', false],
      ],
    },
    {
      what: 'multiple labels still lead a continue to the same loop condition',
      setup: 'outer: inner: do { continue outer; skipped(); } while (fallback()); install();',
      expected: [
        ['fallback', true],
        ['install', true],
      ],
    },
    {
      what: 'finally runs as a break passes through',
      setup: 'do { try { if (stop) break; } finally { fallback(); } install(); } while (false);',
      expected: [
        ['fallback', true],
        ['install', false],
      ],
    },
    {
      what: 'a break does not take a catch clause',
      setup: 'do { try { break; } catch { skipped(); } skipped(); } while (false); install();',
      expected: [['install', true]],
    },
    {
      what: 'an abrupt finally replaces a pending continue',
      setup: 'do { try { continue; } finally { break; } } while (skipped()); install();',
      expected: [['install', true]],
    },
    {
      what: 'a known skipped loop cannot interrupt its label',
      setup: 'outer: { while (false) { break outer; } install(); }',
      expected: [['install', true]],
    },
    {
      what: 'a wrapper with separate arguments',
      setup: 'function run(x = fallback()) { install(); } run.call(null, 1);',
      expected: [
        ['fallback', false],
        ['install', false],
      ],
    },
    {
      what: 'a tagged choice between two source functions',
      setup:
        'function run() { install(); } function noop() {} const pick = flag ? run : noop; pick``;',
      expected: [['install', false]],
    },
    {
      what: 'a definite tagged alias',
      setup: 'function run() { install(); } const pick = run; pick``;',
      expected: [['install', true]],
    },
  ])('$what', ({ setup, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'helper-execution.ts', `${setup} dispatch();`);
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);
    const names = new Set(['fallback', 'install', 'skipped']);
    const work = Array.from(reached, ([call, { complete }]) => {
      const name = call.expression.getText();
      return { name, complete };
    })
      .filter(({ name }) => names.has(name))
      .toSorted((left, right) => left.name.localeCompare(right.name));

    expect(work.map(({ name, complete }) => [name, complete])).toStrictEqual(expected);
  });
});

describe('event clocks and executor-owned holders', () => {
  it.each([
    { base: 'Event', key: 'timeStamp', quiet: true },
    { base: 'Event', key: 'other', quiet: false },
    { base: 'CustomEvent', key: 'timeStamp', quiet: true },
  ])('uses the timestamp proof for $base.$key', ({ base, key, quiet }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'clock.ts',
      `{ class Local extends ${base} { get timeStamp() { return 1; } } new Local().${key}; }`,
    );
    const made = lastNode(parsed.sourceFile, 'new Local()');
    assert(isNewExpression(made));

    expect(eventSubclassConstructor(made.expression)).toBe(true);
    expect(quietEventSubclassRead(made)).toBe(quiet);
  });

  it.each(['!bound;', 'if (bound) {}', 'for (; bound;) {}'])(
    'recognizes a tested binding in %s',
    (use) => {
      using api = openTypeScript();
      using parsed = parseModule(api, 'holder.ts', `const bound = hold(); ${use}`);
      const name = lastNode(parsed.sourceFile, 'bound');
      assert(isIdentifier(name));

      expect(seenBoundUse(name, followed())).toBe(true);
    },
  );

  it('recognizes a tested container member', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'member.ts', 'const box = {}; typeof box.value;');
    const member = lastNode(parsed.sourceFile, 'box.value');
    assert(isPropertyAccessExpression(member) && isIdentifier(member.expression));

    expect(
      seenContainerUse(
        member.expression,
        { executor: parsed.sourceFile, frames: () => [], resolvers: new Set() },
        followed(),
      ),
    ).toBe(true);
  });

  it.each([
    { body: 'const box = {}; box.put = resolve;', held: true },
    { body: 'later(() => { const box = {}; box.put = resolve; });', held: false },
  ])('follows only executor-owned containers in $body', ({ body, held }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'scope.ts', `function run(resolve) { ${body} }`);
    const fn = parsed.sourceFile.statements[0];
    const name = lastNode(parsed.sourceFile, 'resolve');
    assert(fn !== undefined && isFunctionDeclaration(fn) && isIdentifier(name));
    const uses = { executor: fn, frames: () => [], resolvers: new Set<Node>() };

    expect(seenStored(name, name.parent, uses, followed())).toBe(held);
  });
});
