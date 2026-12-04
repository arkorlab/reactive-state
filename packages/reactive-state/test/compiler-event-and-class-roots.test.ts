import {
  type Node,
  isCallExpression,
  isClassDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { accessorClassRoots } from '../src/compiler/array-accessor-classes.ts';
import { accessorExecutionChildren } from '../src/compiler/array-accessor-control.ts';
import { accessorHelperDefaults } from '../src/compiler/array-accessor-defaults.ts';
import { accessorExecutions } from '../src/compiler/array-accessor-execution.ts';
import { keyOf as prototypeKey } from '../src/compiler/class-member-entries.ts';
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
import { keyOf as heldKey } from '../src/compiler/held-class-methods.ts';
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
    { parameters: 'a = (b, install()), b = 0', operand: 'b', mayThrow: true },
    { parameters: 'a = 0, b = (a, install())', operand: 'a', mayThrow: false },
  ])(
    'checks a comma operand at its parameter initialization point in $parameters',
    ({ parameters, operand, mayThrow }) => {
      using api = openTypeScript();
      using parsed = parseModule(api, 'parameter-comma.ts', `function setup(${parameters}) {}`);
      const comma = lastNode(parsed.sourceFile, `${operand}, install()`);
      const after: boolean[] = [];
      accessorExecutionChildren(comma, (child, _certain, afterPossibleThrow) => {
        if (isCallExpression(child)) after.push(afterPossibleThrow === true);
      });

      expect(after).toStrictEqual([mayThrow]);
    },
  );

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

  it.each([
    {
      setup:
        'const { run } = { run() { JSON.parse(text); install(); } }; try { run(); } catch {} dispatch();',
      complete: false,
    },
    {
      setup: 'function run() { install(); JSON.parse(text); } try { run(); } catch {} dispatch();',
      complete: true,
    },
    { setup: 'function run() { JSON.parse(text); install(); } run(); dispatch();', complete: true },
    {
      setup: 'function run() { JSON.parse(text); install(); } try { run(); dispatch(); } catch {}',
      complete: true,
    },
    {
      setup:
        'function run() { JSON.parse(text); install(); } try { run(); } catch (e) { throw e; } dispatch();',
      complete: true,
    },
    {
      setup:
        'function inner() { JSON.parse(text); install(); } function run() { inner(); } try { run(); } catch {} dispatch();',
      complete: false,
    },
    {
      setup: 'function tag() { JSON.parse(text); install(); } try { tag``; } catch {} dispatch();',
      complete: false,
    },
    { setup: 'try { JSON.parse(text); install(); } catch {} dispatch();', complete: false },
    { setup: 'try { JSON.parse(text); install(); dispatch(); } catch {}', complete: true },
    {
      setup: 'try { do { JSON.parse(text); } while (install()); } catch {} dispatch();',
      complete: false,
    },
    {
      setup:
        'function run() { try { JSON.parse(text); } catch {} install(); } try { run(); } catch {} dispatch();',
      complete: true,
    },
    {
      setup: 'function run() { install(); } try { run(JSON.parse(text)); } catch {} dispatch();',
      complete: false,
    },
    { setup: 'function run() { install(); } try { run(1); } catch {} dispatch();', complete: true },
    {
      setup:
        'function run(value = JSON.parse(text)) { install(); } try { run(); } catch {} dispatch();',
      complete: false,
    },
    {
      setup:
        'function run(value = JSON.parse(text)) { install(); } try { run(1); } catch {} dispatch();',
      complete: true,
    },
    {
      setup:
        'function run() { try { JSON.parse(text); install(); } finally { return; } } run(); dispatch();',
      complete: false,
    },
    {
      setup:
        'function run() { try { JSON.parse(text); install(); } finally {} } run(); dispatch();',
      complete: true,
    },
    {
      setup:
        'function run() { JSON.parse(text); install(); } try { run(); } finally { dispatch(); }',
      complete: false,
    },
  ])('checks handler recovery before dispatch in $setup', ({ setup, complete }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'caught-helper.ts', setup);
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const install = lastNode(parsed.sourceFile, 'install()');
    assert(isCallExpression(install));
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);

    expect(reached.get(install)?.complete).toBe(complete);
  });

  it.each([
    { body: 'class Reader { read(o) { return o.#value; } }', owners: ['Outer'] },
    { body: 'class Reader { #value; read(o) { return o.#value; } }', owners: ['Reader'] },
    {
      body: 'class Reader extends obj.#value { #value; read(o) { return o.#value; } }',
      owners: ['Outer', 'Reader'],
    },
    {
      body: 'class Reader { [obj.#value]() {} read(o) { class Nested { read(n) { return n.#value; } } } }',
      owners: ['Outer', 'Outer'],
    },
  ])('uses the declaring class of private reads in $body', ({ body, owners }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'private-reads.ts',
      `class Outer { get #value() { return 1; } read(obj) { ${body} } }`,
    );
    const declared = new Map<string, Node>();
    const reads: (string | undefined)[] = [];
    const held: (string | undefined)[] = [];
    const visit = (node: Node): void => {
      if (isClassDeclaration(node) && node.name !== undefined) declared.set(node.name.text, node);
      if (isPropertyAccessExpression(node) && isPrivateIdentifier(node.name)) {
        reads.push(prototypeKey(node.name));
        held.push(heldKey(node.name));
      }
      node.forEachChild(visit);
    };
    visit(parsed.sourceFile);

    const keys = owners.map((owner) => `#value@${declared.get(owner)?.pos}`);

    expect(reads).toStrictEqual(keys);
    expect(held).toStrictEqual(keys);
  });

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

describe('early failures in catch bindings', () => {
  it.each([
    {
      what: 'an object binding default before the inner handler body',
      statement: 'try { throw {}; } catch ({ code = readCode() }) {}',
      possible: true,
    },
    {
      what: 'an array binding of the exception',
      statement: 'try { throw supplied; } catch ([code]) {}',
      possible: true,
    },
    {
      what: 'a throwing binding with a normally completing finalizer',
      statement: 'try { throw supplied; } catch ({ code }) {} finally {}',
      possible: true,
    },
    {
      what: 'an ordinary exception binding',
      statement: 'try { throw supplied; } catch (error) {}',
      possible: false,
    },
    {
      what: 'a handler that has no binding',
      statement: 'try { throw supplied; } catch {}',
      possible: false,
    },
    {
      what: 'a destructured binding whose handler never runs',
      statement: 'try {} catch ({ code }) {}',
      possible: false,
    },
    {
      what: 'an abrupt finalizer that replaces the binding failure',
      statement: 'try { throw supplied; } catch ({ code }) {} finally { return; }',
      possible: false,
    },
  ])('$what', ({ statement, possible }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'catch-binding.ts',
      `function prepare() {
        try {
          do { ${statement} } while (false);
        } catch { install(); }
      }
      prepare(); dispatch();`,
    );
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);
    const installations = [...reached]
      .filter(([call]) => call.expression.getText() === 'install')
      .map(([, execution]) => execution.complete);

    expect(installations).toStrictEqual(possible ? [false] : []);
  });
});

describe('execution of catch bindings and switch selectors', () => {
  it.each([
    {
      what: 'an incompatible object catch binding',
      code: 'try { throw null; } catch ({ item }) { skipped(); } install();',
      expected: [],
    },
    {
      what: 'an incompatible array catch binding',
      code: 'try { throw undefined; } catch ([item]) { skipped(); } install();',
      expected: [],
    },
    {
      what: 'an outer catch and intervening finally for an incompatible binding',
      code: 'try { try { throw null; } catch ({ item }) { skipped(); } finally { cleanup(); } } catch { install(); }',
      expected: ['cleanup', 'install'],
    },
    {
      what: 'an identifier catch binding still accepts null',
      code: 'try { throw null; } catch (item) { cleanup(); } install();',
      expected: ['cleanup', 'install'],
    },
    {
      what: 'fallthrough skips a later selector but reaches its statements',
      code: 'switch (1) { case 1: case skipped(): install(); break; }',
      expected: ['install'],
    },
    {
      what: 'a selector before the first known match can still run',
      code: 'switch (1) { case cleanup(): break; case 1: case skipped(): install(); break; }',
      expected: ['cleanup', 'install'],
    },
    {
      what: 'a selector after default is searched before choosing the default',
      code: 'switch (1) { default: install(); break; case cleanup(): break; }',
      expected: ['cleanup', 'install'],
    },
    {
      what: 'an earlier possible match cannot suppress a later possible selector',
      code: 'switch (supplied) { case 1: break; case cleanup(): break; }',
      expected: ['cleanup'],
    },
    {
      what: 'written selectors use strict primitive equality',
      code: 'switch (1) { case "1": skipped(); break; case 1: install(); break; }',
      expected: ['install'],
    },
    {
      what: 'an earlier break prevents fallthrough to an unselected case body',
      code: 'switch (1) { case 1: install(); break; case 2: skipped(); }',
      expected: ['install'],
    },
  ])('$what', ({ code, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'execution-branches.ts',
      `function prepare() { ${code} } prepare(); dispatch();`,
    );
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);
    const names = new Set(['cleanup', 'install', 'skipped']);
    const selected = Array.from(reached.keys(), (call) => call.expression.getText())
      .filter((call) => names.has(call))
      .toSorted((left, right) => left.localeCompare(right));

    expect(selected).toStrictEqual(expected);
  });
});

describe('exceptions from earlier expressions in the same statement', () => {
  it.each([
    { code: 'consume(readTitle(), install());', complete: false },
    { code: 'consume("title", install());', complete: true },
    { code: 'consume(readTitle(), install());', completesInTry: true, complete: true },
    { code: 'new Holder(readTitle(), install());', complete: false },
    { code: 'new Holder(1, install());', complete: true },
    { code: '(readTitle(), install());', complete: false },
    { code: '(1, install());', complete: true },
    { code: 'const title = readTitle(), registered = install();', complete: false },
    { code: 'const title = "title", registered = install();', complete: true },
    { code: 'const { title } = record, registered = install();', complete: false },
    { code: 'const items = [readTitle(), install()];', complete: false },
    { code: 'const items = [0, , install()];', complete: true },
    { code: 'const items = [...itemsOf(record), install()];', complete: false },
  ])('tracks preceding expressions in $code', ({ code, completesInTry = false, complete }) => {
    using api = openTypeScript();
    const call = completesInTry
      ? 'try { run(); dispatch(); } catch {}'
      : 'try { run(); } catch {} dispatch();';
    using parsed = parseModule(
      api,
      'ordered-handler-edges.ts',
      `function run() { ${code} } ${call}`,
    );
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const install = lastNode(parsed.sourceFile, 'install()');
    assert(isCallExpression(install));
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);

    expect(reached.get(install)?.complete).toBe(complete);
  });
});

describe('helper arguments inside a recovering try', () => {
  it.each([
    { options: '{ enabled: true }', complete: true },
    { options: '{ items: [null, , { index: -2 }], active: false }', complete: true },
    { options: '[0, , { sample: () => read() }]', complete: true },
    { options: '{ read() { return JSON.parse(text); } }', complete: true },
    { options: '{ enabled: JSON.parse(text) }', complete: false },
    { options: '[0, { enabled: JSON.parse(text) }]', complete: false },
    { options: '{ [readKey()]: true }', complete: false },
    { options: '{ ...settings }', complete: false },
    { options: '[...settings]', complete: false },
  ])('checks literal argument evaluation in $options', ({ options, complete }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'literal-helper-options.ts',
      `function prepare(options) { install(); }
       try { prepare(${options}); } catch {}
       dispatch();`,
    );
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const install = lastNode(parsed.sourceFile, 'install()');
    assert(isCallExpression(install));
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);

    expect(reached.get(install)?.complete).toBe(complete);
  });
});

describe('local returns after caught exceptions', () => {
  it.each([
    {
      what: 'returning from the function that contains the dispatch',
      setup: 'try { read(); install(); } catch { return; } dispatch();',
      complete: true,
    },
    {
      what: 'returning through an outer catch in the same function',
      setup: 'try { try { read(); install(); } catch { return; } } catch {} dispatch();',
      complete: true,
    },
    {
      what: 'an earlier outer recovery remains possible before a local return',
      setup:
        'try { readOuter(); try { read(); install(); } catch { return; } } catch {} dispatch();',
      complete: false,
    },
    {
      what: 'a conditional return with a normal catch path',
      setup: 'try { read(); install(); } catch { if (stop) return; } dispatch();',
      complete: false,
    },
    {
      what: 'a return operand that could throw into an outer catch',
      setup: 'try { try { read(); install(); } catch { return recover(); } } catch {} dispatch();',
      complete: false,
    },
    {
      what: 'a catch that rethrows into an outer catch',
      setup:
        'try { try { read(); install(); } catch (error) { throw error; } } catch {} dispatch();',
      complete: false,
    },
    {
      what: 'a finalizer that may return from the function containing dispatch',
      setup: 'try { read(); install(); } finally { if (stop) return; } dispatch();',
      complete: true,
    },
    {
      what: 'a jump that resumes after the enclosing label',
      setup: 'done: { try { read(); install(); } catch { break done; } } dispatch();',
      complete: false,
    },
    {
      what: 'dispatch within a catch before returning',
      setup: 'try { read(); install(); } catch { dispatch(); return; }',
      complete: false,
    },
    {
      what: 'dispatch in the caller after the callee catches and returns',
      setup: 'try { read(); install(); } catch { return; }',
      caller: true,
      complete: false,
    },
  ])('$what', ({ setup, caller = false, complete }) => {
    using api = openTypeScript();
    const source = `function run() { ${setup} } ${caller ? 'run(); dispatch();' : ''}`;
    using parsed = parseModule(api, 'handler-returns.ts', source);
    const { sourceFile } = parsed;
    const [fn] = sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const operation = lastNode(sourceFile, 'dispatch()');
    const install = lastNode(sourceFile, 'install()');
    assert(isCallExpression(install));

    const reached = accessorExecutions(sourceFile, operation, caller ? sourceFile : fn);

    expect(reached.get(install)?.complete).toBe(complete);
  });
});

describe('construction through a native bind result', () => {
  it.each([
    {
      setup: 'const Bound = Installer.bind(null); new Bound();',
      seen: ['first', 'install', 'second'],
    },
    {
      setup: 'const Bound = Installer.bind(...[null, { value: "set" }]); new Bound();',
      seen: ['install', 'second'],
    },
    {
      setup:
        'const First = Installer.bind(null, { value: "set" }); const Second = First.bind(null, "tail"); const Alias = Second; new Alias();',
      seen: ['install'],
    },
    {
      setup:
        'const Bound = Installer.bind(null, { value: "set" }); Reflect.construct(Bound, ["tail"]);',
      seen: ['install'],
    },
    {
      setup: 'const Bound = Installer.bind(null, ...supplied); new Bound("tail");',
      seen: ['first', 'install', 'second'],
    },
    {
      setup:
        'class Derived extends Installer {} const Bound = Derived.bind(null, { value: "set" }); class Leaf extends Bound {} new Leaf();',
      seen: ['install', 'second'],
    },
    {
      setup:
        'class Derived extends Installer {} const First = Derived.bind(null); const Bound = First.bind(null, {}); class Leaf extends Bound {} new Leaf("tail");',
      seen: ['first', 'install'],
    },
    {
      setup: `class Left extends Installer.bind(null, { value: 'set' }) {}
        class Right extends Installer.bind(null, undefined, 'tail') {}
        new (choice ? Left : Right)();`,
      seen: ['first', 'install', 'second'],
    },
    { setup: 'new Installer({ value: "set" }, "tail");', seen: ['install'] },
    {
      setup: 'Installer.bind = () => class {}; const Bound = Installer.bind(null); new Bound();',
      seen: [],
    },
  ])('reads known bound positions in $setup', ({ setup, seen }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'bound-installer.ts',
      `class Installer {
        constructor({ value = first() } = {}, tail = second()) { install(); }
       }
       ${setup} dispatch();`,
    );
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const reached = accessorExecutions(parsed.sourceFile, point, parsed.sourceFile);
    const calls = Array.from(reached.keys(), (call) => call.expression.getText());

    expect(
      calls
        .filter((name) => ['first', 'install', 'second'].includes(name))
        .toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual(seen);
  });
});

describe('completion of switch entries and reachable finalizers', () => {
  it.each([
    {
      setup: 'switch (1) { case 1: install(); break; }',
      complete: true,
    },
    {
      setup: 'switch (1) { case 1: case 2: install(); break; }',
      complete: true,
    },
    {
      setup: 'switch (1) { case 1: read(); case 2: install(); break; }',
      complete: false,
    },
    {
      setup: 'switch (1) { case read(): break; case 1: install(); break; }',
      complete: false,
    },
    {
      setup: 'switch (supplied) { case 1: install(); break; }',
      complete: false,
    },
    {
      setup: 'try { while (true) {} } finally { install(); }',
      complete: undefined,
    },
    {
      setup: 'try { throw 1; } catch { while (true) {} } finally { install(); }',
      complete: undefined,
    },
    {
      setup: 'try { try { while (true) {} } finally { return; } } finally { install(); }',
      complete: undefined,
    },
    {
      setup: 'try { return; } finally { install(); }',
      complete: true,
    },
    {
      setup: 'try { throw 1; } finally { install(); }',
      complete: true,
    },
  ])('tracks reachable installations in $setup', ({ setup, complete }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'switch-and-finalizer.ts',
      `function run() { ${setup} } try { run(); } catch {} dispatch();`,
    );
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const install = lastNode(parsed.sourceFile, 'install()');
    assert(isCallExpression(install));

    expect(
      accessorExecutions(parsed.sourceFile, point, parsed.sourceFile).get(install)?.complete,
    ).toBe(complete);
  });
});

describe('failure while evaluating an invocation target or template substitution', () => {
  it.each([
    {
      setup:
        'const registry = { slot: 0 }; try { registry.slot = install(); } catch {} dispatch();',
      complete: true,
    },
    {
      setup:
        'const registry = { set slot(value) { throw 1; } }; try { registry.slot = install(); } catch {} dispatch();',
      complete: true,
    },
    {
      setup:
        'const registry = {}; const key = "slot"; try { registry[key] = install(); } catch {} dispatch();',
      complete: true,
    },
    { setup: 'try { getRegistry().slot = install(); } catch {} dispatch();', complete: false },
    {
      setup: 'const registry = {}; try { registry[readKey()] = install(); } catch {} dispatch();',
      complete: false,
    },
    {
      setup:
        'const registry = { get slot() { return read(); } }; try { registry.slot += install(); } catch {} dispatch();',
      complete: false,
    },
    {
      setup: 'try { registry.slot = install(); } catch {} const registry = {}; dispatch();',
      complete: false,
    },
    { setup: 'try { value = install(); let value; } catch {} dispatch();', complete: true },
    { setup: 'try { missing, install(); } catch {} dispatch();', complete: false },
    { setup: 'try { 1, install(); } catch {} dispatch();', complete: true },
    {
      setup: 'const ready = 1; try { ready, install(); } catch {} dispatch();',
      complete: true,
    },
    {
      setup: 'try { for (prepare(); install(); ) { break; } } catch {} dispatch();',
      complete: false,
    },
    {
      setup: 'try { for (let i = prepare(); install(); ) { break; } } catch {} dispatch();',
      complete: false,
    },
    {
      setup: 'try { for (let i = 0; install(); ) { break; } } catch {} dispatch();',
      complete: true,
    },
    {
      setup: 'const ready = 1; try { for (ready; install(); ) { break; } } catch {} dispatch();',
      complete: true,
    },
    {
      setup:
        'const ready = 1; try { for (let i = ready; install(); ) { break; } } catch {} dispatch();',
      complete: true,
    },
    {
      setup: 'try { for (let ready = 1, i = ready; install(); ) { break; } } catch {} dispatch();',
      complete: true,
    },
    {
      setup: 'try { for (ready; install(); ) { break; } } catch {} dispatch();',
      complete: false,
    },
    {
      setup: 'try { for (ready; install(); ) { break; } } catch {} const ready = 1; dispatch();',
      complete: false,
    },
    {
      setup: 'try { for (let i = ready, ready = 1; install(); ) { break; } } catch {} dispatch();',
      complete: false,
    },
    {
      setup:
        'function run() { try { for (ready; install(); ) { break; } } catch {} } run(); const ready = 1; dispatch();',
      complete: false,
    },
    {
      setup:
        'function run(ready) { try { for (ready; install(); ) { break; } } catch {} } run(1); dispatch();',
      complete: true,
    },
    {
      setup:
        'function run(value = (() => { try { for (ready; install(); ) { break; } } catch {} })(), ready = 1) {} run(); dispatch();',
      complete: false,
    },
    {
      setup:
        'try { switch (1) { case 0: const ready = 1; break; case 1: for (ready; install();) break; } } catch {} dispatch();',
      complete: false,
    },
    {
      setup:
        'try { switch (0) { case 0: const ready = 1; case 1: for (ready; install();) break; } } catch {} dispatch();',
      complete: true,
    },
    {
      setup:
        'try { switch (1) { case 0: var ready = 1; break; case 1: for (ready; install();) break; } } catch {} dispatch();',
      complete: true,
    },
    {
      setup:
        'const resource = {}; try { for (using handle = resource; install();) break; } catch {} dispatch();',
      complete: false,
    },
    {
      setup:
        'const resource = {}; try { for (await using handle = resource; install();) break; } catch {} dispatch();',
      complete: false,
    },
    {
      setup:
        'const resource = null; try { for (using handle = resource; install();) break; } catch {} dispatch();',
      complete: true,
    },
    {
      setup: 'try { for (; install(); ) { break; } } catch {} dispatch();',
      complete: true,
    },
    { setup: 'try { getRegistry()[install()]; } catch {} dispatch();', complete: false },
    {
      setup: 'const registry = {}; try { registry[install()]; } catch {} dispatch();',
      complete: true,
    },
    { setup: `try { \`\${readTitle()}\${install()}\`; } catch {} dispatch();`, complete: false },
    { setup: `try { \`\${1}\${install()}\`; } catch {} dispatch();`, complete: true },
    {
      setup: 'try { ({ first: readTitle(), later: install() }); } catch {} dispatch();',
      complete: false,
    },
    { setup: 'try { ({ first: 1, later: install() }); } catch {} dispatch();', complete: true },
    { setup: 'try { ({ [readTitle()]: install() }); } catch {} dispatch();', complete: false },
    { setup: 'try { readTitle() + install(); } catch {} dispatch();', complete: false },
    { setup: 'try { 1 + install(); } catch {} dispatch();', complete: true },
    { setup: 'try { getConsumer()(install()); } catch {} dispatch();', complete: false },
    { setup: 'try { getConsumer()(install()); dispatch(); } catch {}', complete: true },
    {
      setup: 'try { consume(install()); } catch {} const consume = () => {}; dispatch();',
      complete: false,
    },
    { setup: 'try { new (getType())(install()); } catch {} dispatch();', complete: false },
    {
      setup: 'function consume(value) {} try { consume(install()); } catch {} dispatch();',
      complete: true,
    },
    {
      setup:
        'const registry = { get install() { return select(); } }; try { registry.install(); } catch {} dispatch();',
      target: 'registry.install()',
      complete: false,
    },
    {
      setup: 'const registry = { install() {} }; try { registry.install(); } catch {} dispatch();',
      target: 'registry.install()',
      complete: true,
    },
    {
      setup: `try { tag\`\${readTitle()}\${install()}\`; } catch {} dispatch();`,
      complete: false,
    },
    {
      setup: `try { tag\`\${1}\${install()}\`; } catch {} dispatch();`,
      complete: true,
    },
  ])('tracks invocation order in $setup', ({ setup, target = 'install()', complete }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'invocation-target.ts', setup);
    const point = lastNode(parsed.sourceFile, 'dispatch()');
    const install = lastNode(parsed.sourceFile, target);
    assert(isCallExpression(install));

    expect(
      accessorExecutions(parsed.sourceFile, point, parsed.sourceFile).get(install)?.complete,
    ).toBe(complete);
  });
});
