import {
  type Expression,
  isArrayLiteralExpression,
  isBlock,
  isCallExpression,
  isClassDeclaration,
  isExpressionStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isVariableStatement,
} from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { globalPathOf } from '../src/compiler/code-globals.ts';
import { functionNodes } from '../src/compiler/cross-functions.ts';
import { objectMethods } from '../src/compiler/held-object-methods.ts';
import { instanceFields } from '../src/compiler/instance-fields.ts';
import { answersOf } from '../src/compiler/kept-code.ts';
import { unknownMethod } from '../src/compiler/method-uncertainty.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { framedFormalValues } from '../src/compiler/write-collection-helpers.ts';
import { declaringOf } from '../src/compiler/write-declarations.ts';
import type { Callees } from '../src/compiler/write-handed-formals.ts';
import { formalBehind } from '../src/compiler/write-handed-origins.ts';
import { observedAllocations } from '../src/compiler/write-instance-receivers.ts';
import { observedMethodFields } from '../src/compiler/write-observed-method-fields.ts';

function classesOf(callee: Expression) {
  const declaration = isIdentifier(callee) ? declaringOf(callee)?.own : undefined;
  return declaration !== undefined && isClassDeclaration(declaration) ? [declaration] : [];
}

const CALLEES: Callees = {
  functionsOf: (callee, keys) => ({ functions: functionNodes(callee, keys), unread: false }),
  classesOf,
  classesAlone: (callee) => classesOf(callee).length > 0,
  replacedOn: (callee, key) => functionNodes(callee, [key]).length > 0,
  nativeShadowed: () => false,
  givenOn: vi.fn<Callees['givenOn']>(),
  nativePathOf: (callee) => {
    const path = globalPathOf(callee)?.join('.');
    return path === 'Reflect.construct' ? path : undefined;
  },
  nativeOpen: () => false,
};

describe('detached and replaced wrappers of static methods', () => {
  const writing = 'class Box { static item = {}; static install() { this.item = original; } }';
  const nested = `class Box { static item = {}; static install() { this.item = original; }
    static setup() { Box.install(); } }`;

  it.each([
    {
      what: 'runs explicit writes through a detached static method',
      body: `${nested} const setup = Box.setup; setup(); return Box.item;`,
    },
    {
      what: 'follows a chain of constant detached aliases',
      body: `${nested} const setup = Box.setup; const run = setup; run(); return Box.item;`,
    },
    {
      what: 'does not invent this for a detached static method',
      body: `${writing} const run = Box.install; run(); return Box.item;`,
      expected: false,
    },
    {
      what: 'keeps a detached local function of the same name separate',
      body: `${nested} const setup = Box.setup; { const setup = () => {}; setup(); } return Box.item;`,
      expected: false,
    },
    {
      what: 'does not invoke the method through a definite own call wrapper',
      body: `${writing} Box.install.call = () => {}; Box.install.call(Box); return Box.item;`,
      expected: false,
    },
    {
      what: 'does not invoke the method through a definite own apply wrapper',
      body: `${writing} Box.install['apply'] = () => {}; Box.install.apply(Box, []); return Box.item;`,
      expected: false,
    },
    {
      what: 'a non-callable own replacement never enters the original method',
      body: `${writing} Box.install.call = {}; try { Box.install.call(Box); } catch {}
        return Box.item;`,
      expected: false,
    },
    {
      what: 'an own call wrapper returning an empty object does not run the method',
      body: `${writing} Box.install.call = () => ({}); Box.install.call(Box); return Box.item;`,
      expected: false,
    },
    {
      what: 'an own apply wrapper returning nested literal data does not run the method',
      body: `${writing} Box.install.apply = function () { return [{ item: 1 }]; };
        Box.install.apply(Box, []); return Box.item;`,
      expected: false,
    },
    {
      what: 'an own wrapper evaluating a forwarding call in a literal may still run the method',
      body: `${writing} Box.install.call = () => ({ item: Box.install() });
        Box.install.call(Box); return Box.item;`,
    },
    {
      what: 'does not invoke a method through a proved own wrapper on an alias',
      body: `${writing} const install = Box.install; install.call = () => {}; install.call(Box); return Box.item;`,
      expected: false,
    },
    {
      what: 'runs the native call wrapper explicitly installed on the method',
      body: `${writing} Box.install.call = Function.prototype.call; Box.install.call(Box); return Box.item;`,
    },
    {
      what: 'restores native apply through a constant alias',
      body: `${writing} const apply = Function.prototype.apply; Box.install.apply = () => {};
        Box.install.apply = apply; Box.install.apply(Box, []); return Box.item;`,
    },
    {
      what: 'uses the installed native apply argument list through a call-named slot',
      body: `class Box { static item = {}; static install(x) { this.item = x; } }
        Box.install.call = Function.prototype.apply; Box.install.call(Box, [original]); return Box.item;`,
    },
    {
      what: 'uses the explicit target of an installed Reflect.apply',
      body: `${writing} function helper() {} helper.call = Reflect.apply;
        helper.call(Box.install, Box, []); return Box.item;`,
    },
    {
      what: 'keeps native dispatch possible after a conditional wrapper restoration',
      body: `${writing} Box.install.call = () => {}; if (flag) Box.install.call = Function.prototype.call;
        Box.install.call(Box); return Box.item;`,
    },
    {
      what: 'keeps the final plain no-op after restoring a native wrapper',
      body: `${writing} Box.install.call = Function.prototype.call; Box.install.call = () => {};
        Box.install.call(Box); return Box.item;`,
      expected: false,
    },
    {
      what: 'retains a native wrapper before the replacement',
      body: `${writing} Box.install.call(Box); Box.install.call = () => {}; return Box.item;`,
    },
    {
      what: 'retains native dispatch when replacement is conditional',
      body: `${writing} if (flag) Box.install.call = () => {}; Box.install.call(Box); return Box.item;`,
    },
    {
      what: 'retains native dispatch after deletion of the wrapper',
      body: `${writing} Box.install.call = () => {}; delete Box.install.call; Box.install.call(Box); return Box.item;`,
    },
    {
      what: 'retains native dispatch after a captured alias deletes the wrapper',
      body: `${writing} const install = Box.install; Box.install.call = () => {};
        delete install.call; Box.install.call(Box); return Box.item;`,
    },
    {
      what: 'retains native dispatch after a class binding changes',
      body: `class Box { static install() {} } Box.install.call = () => {};
        class Other { static item = {}; static install() { this.item = original; } }
        Box = Other; Box.install.call(Box); return Other.item;`,
    },
    {
      what: 'keeps Reflect.apply independent of the method own wrapper',
      body: `${writing} Box.install.apply = () => {}; Reflect.apply(Box.install, Box, []); return Box.item;`,
    },
    {
      what: 'keeps a wrapper replacement on an unrelated method separate',
      body: `${writing} class Other { static install() {} } Other.install.call = () => {};
        Box.install.call(Box); return Box.item;`,
    },
  ])('$what', ({ body, expected = true }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'static-detached-and-wrapper-writes.ts',
      `export function outer(original) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('writes through an invoked static method receiver', () => {
  const box = 'class Box { static item = {}; static initialize() { this.item = original; } }';
  const supplied =
    'class Box { static item = {}; static initialize(value) { this.item = value; } }';
  const withInput =
    'class Box { static item = {}; static initialize(value = original) { this.item = value; } }';

  it.each([
    { what: 'a direct receiver call', body: `${box} Box.initialize(); return Box.item;` },
    {
      what: 'a call through an alias of the receiver',
      body: `${box} const Alias = Box; Alias['initialize'](); return Box.item;`,
    },
    {
      what: 'an inherited method using the derived receiver',
      body: `${box} class Child extends Box {} Child.initialize(); return Child.item;`,
    },
    {
      what: 'a static action selected by a runtime configuration key',
      body: `${box} Box[action](); return Box.item;`,
    },
    {
      what: 'an inherited static action selected by a runtime key',
      body: `${box} class Child extends Box {} Child[action](); return Child.item;`,
    },
    {
      what: 'a runtime action receives the directly supplied argument',
      body: `${supplied} Box[action](original); return Box.item;`,
    },
    {
      what: 'a runtime action leaves unrelated field names clear',
      body: `${box} Box[action](); return Box.title;`,
      expected: false,
    },
    {
      what: 'a runtime action on a different class stays separate',
      body: `${box} class Other { static initialize() {} } Other[action](); return Box.item;`,
      expected: false,
    },
    {
      what: 'a runtime action cannot select an overridden base method',
      body: `${box} class Child extends Box { static initialize() {} } Child[action](); return Child.item;`,
      expected: false,
    },
    {
      what: 'a runtime key cannot select a private static method',
      body: `class Box { static item = {}; static #initialize() { this.item = original; } }
        Box[action](); return Box.item;`,
      expected: false,
    },
    {
      what: 'a read before a runtime action cannot see its assignment',
      body: `${box} const before = Box.item; Box[action](); return before;`,
      expected: false,
    },
    {
      what: 'a static method invoked through native call',
      body: `${box} Box.initialize.call(Box); return Box.item;`,
    },
    {
      what: 'native call stores the argument on a different receiver class',
      body: `${supplied} class Other { static item = {}; }
        Box.initialize.call(Other, original); return Other.item;`,
    },
    {
      what: 'a borrowed native call does not write to the source class',
      body: `${box} class Other {} Box.initialize.call(Other); return Box.item;`,
      expected: false,
    },
    {
      what: 'native apply uses a known array-like argument',
      body: `${supplied} Box.initialize.apply(Box, { 0: original, length: 1 }); return Box.item;`,
    },
    {
      what: 'native Reflect.apply projects its known argument list',
      body: `${supplied} Reflect.apply(Box.initialize, Box, [original]); return Box.item;`,
    },
    {
      what: 'a bound static method preserves its first receiver and captured input',
      body: `${supplied} class Other {} const save = Box.initialize.bind(Box, original);
        save.call(Other); return Box.item;`,
    },
    {
      what: 'binding a static method does not invoke it',
      body: `${box} const save = Box.initialize.bind(Box); return Box.item;`,
      expected: false,
    },
    {
      what: 'a static method whose source name is call',
      body: 'class Box { static item = {}; static call() { this.item = original; } } Box.call(); return Box.item;',
    },
    {
      what: 'a snapshot before a borrowed invocation stays fresh',
      body: `${box} const before = Box.item; Box.initialize.call(Box); return before;`,
      expected: false,
    },
    {
      what: 'a method storing the selected actual argument',
      body: `${supplied} Box.initialize(original); return Box.item;`,
    },
    {
      what: 'a method storing a fresh actual argument',
      body: `${supplied} Box.initialize({}); return Box.item;`,
      expected: false,
    },
    {
      what: 'a method storing a fresh supplied argument skips its default',
      body: `${withInput} Box.initialize({}); return Box.item;`,
      expected: false,
    },
    {
      what: 'an omitted method argument uses the source default',
      body: `${withInput} Box.initialize(); return Box.item;`,
    },
    { what: 'an uncalled method', body: `${box} return Box.item;`, expected: false },
    {
      what: 'a read before the method call',
      body: `${box} const before = Box.item; Box.initialize(); return before;`,
      expected: false,
    },
    {
      what: 'a call on a separate receiver',
      body: `${box} class Child extends Box {} Child.initialize(); return Box.item;`,
      expected: false,
    },
    {
      what: 'a shadowing method on the actual receiver',
      body: `${box} class Child extends Box { static initialize() {} } Child.initialize(); return Child.item;`,
      expected: false,
    },
    {
      what: 'a separate member on the same receiver',
      body: `${box} Box.initialize(); return Box.title;`,
      expected: false,
    },
    {
      what: 'a method call in an uncalled local helper',
      body: `${box} function initialize() { Box.initialize(); } return Box.item;`,
      expected: false,
    },
    {
      what: 'a method body that only defines a writing closure',
      body: `class Box { static item = {}; static initialize() {
        const fill = () => { this.item = original; };
      } } Box.initialize(); return Box.item;`,
      expected: false,
    },
    {
      what: 'a generator body whose iterator was not resumed',
      body: 'class Box { static item = {}; static *initialize() { this.item = original; } } Box.initialize(); return Box.item;',
      expected: false,
    },
  ])('$what', ({ body, expected = true }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'static-method-writes.ts',
      `export function outer(original) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('writes reached through nested static methods', () => {
  const source = `class Base {
    static item = {};
    static initialize() { this.item = original; }
    static setup() { this.initialize(); }
  }`;
  const explicitly = 'class Child extends Base { static named() { Base.initialize(); } }';

  it.each([
    {
      what: 'ignores an uncalled explicit inner invocation',
      body: `${explicitly} return Base.item;`,
      expected: false,
    },
    {
      what: 'runs a reached explicit inner invocation',
      body: `${explicitly} Child.named(); return Base.item;`,
    },
    {
      what: 'runs an explicit inner invocation through a call without a receiver',
      body: `${explicitly} Child.named.call(); return Base.item;`,
    },
    {
      what: 'does not invent a receiver for a call without a receiver',
      body: 'Base.initialize.call(); return Base.item;',
      expected: false,
    },
    {
      what: 'retains an explicit static write from a visible escaped method',
      body: `${explicitly} register(Child.named); return Base.item;`,
    },
    {
      what: 'follows a local alias of a static callback handed to an unknown call',
      body: `${explicitly} const callback = Child.named; register(callback); return Base.item;`,
    },
    {
      what: 'keeps a non-invoking source call from running its static argument',
      body: `${explicitly} function ignore(callback) {} ignore(Child.named); return Base.item;`,
      expected: false,
    },
    {
      what: 'does not invent a class receiver for an escaped static method',
      body: 'register(Base.initialize); return Base.item;',
      expected: false,
    },
    {
      what: 'does not run a static callback when Reflect.apply has no valid list',
      body: `${explicitly} Reflect.apply(Child.named, undefined, null); return Base.item;`,
      expected: false,
    },
    {
      what: 'attributes an explicit inner call to its own receiver',
      body: `${explicitly} Child.named(); return Child.item;`,
    },
    {
      what: 'uses the actual subclass as the inner receiver',
      body: 'class Child extends Base {} Child.setup(); return Child.item;',
    },
    {
      what: 'uses the borrowed receiver throughout nested static calls',
      body: 'class Child extends Base {} Base.setup.call(Child); return Child.item;',
    },
    {
      what: 'retains nested writes through an unresolved method selection',
      body: 'class Child extends Base {} Child[action](); return Child.item;',
    },
    {
      what: 'keeps the declaring base separate from the receiver',
      body: 'class Child extends Base {} Child.setup(); return Base.item;',
      expected: false,
    },
    {
      what: 'uses the actual subclass override for the inner method',
      body: 'class Child extends Base { static initialize() {} } Child.setup(); return Child.item;',
      expected: false,
    },
    {
      what: 'keeps a read before the outer call separate',
      body: 'class Child extends Base {} const snapshot = Child.item; Child.setup(); return snapshot;',
      expected: false,
    },
    {
      what: 'keeps an explicit inner call after the first await separate',
      body: `class Child extends Base { static async later() { await 0; Base.initialize(); } }
        Child.later(); return Base.item;`,
      expected: false,
    },
    {
      what: 'retains reached writes beside a repeated method call',
      body: `class Child extends Base { static cycle() { if (flag) this.cycle(); this.setup(); } }
        Child.cycle(); return Child.item;`,
    },
    {
      what: 'retains a receiver-relative call inside a reached local arrow',
      body: `class Child extends Base { static run() { const work = () => this.setup(); work(); } }
        Child.run(); return Child.item;`,
    },
    {
      what: 'keeps a local arrow deferred when the static method only creates it',
      body: `class Child extends Base { static run() { const work = () => this.setup(); } }
        Child.run(); return Child.item;`,
      expected: false,
    },
    {
      what: 'retains a value handed to an inner static method',
      body: `class Child extends Base {
        static install(value) { this.item = value; }
        static run() { this.install(original); }
      } Child.run(); return Child.item;`,
    },
  ])('$what', ({ body, expected = true }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'nested-static-method-writes.ts',
      `export function outer(original) { ${source} ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('native JSON reviver results and reflected receiver descriptors', () => {
  const native: Callees = { ...CALLEES, nativePathOf: (value) => globalPathOf(value)?.join('.') };
  const lookup = 'class Lookup { static slot = {}; }';
  const accessor = 'static get slot() { return {}; } static set slot(v) { this.saved = v; }';

  it.each([
    ['return JSON.parse.call(null, "{}", () => original);', false, true],
    ['return JSON.parse.apply(null, ["{}", () => original]);', false, true],
    ['return Reflect.apply(JSON.parse, null, ["{}", () => original]);', false, true],
    ['const parse = JSON.parse; return parse.call(null, "{}", () => original);', false, true],
    ['const list = ["{}", () => original]; return JSON.parse.apply(null, list);', false, true],
    ['return JSON.parse.call(null, "{}", () => ({ child: original }));', false, false],
    ['return JSON.parse.call(null, "{}", () => ({ child: original }));', true, true],
    ['return JSON.parse.apply(null, ["invalid", () => original]);', true, false],
    ['return Reflect.apply(JSON.parse, original, ["{}", () => ({})]);', true, false],
    ['return JSON.parse.call(null, "{}", 42, original);', true, false],
    ['return JSON.parse.apply(null, list);', true, true],
    ['return JSON.parse.call(null, "{}", ...callbacks);', false, true],
    ['return JSON.parse.call(null, "{}", () => original, ...unused);', false, true],
    ['return JSON.parse.call(null, "invalid", ...callbacks);', false, false],
    ['return JSON.parse.call(null, "{}", function() { return this; });', false, false],
    ['return JSON.parse("0", (_k, _v, ...{ source = original }) => source);', false, true],
    ['return JSON.parse("0", (_k, _v, ...{ source: text = original }) => text);', true, true],
    ['return JSON.parse("0", (_k, _v, ...{ source = "fresh" }) => source);', false, false],
    [
      'return JSON.parse.apply(null, ["0", (_k, _v, { source = original }) => source]);',
      false,
      false,
    ],
    [
      'return Reflect.apply(JSON.parse, null, ["{}", (_k, _v, { source = original }) => source]);',
      false,
      true,
    ],
    ['return JSON.parse.apply(null, ["{}", async () => original]);', false, false],
    ['return JSON.parse.apply(null, ["{}", async () => original]);', true, true],
    ['const parse = JSON.parse.bind(null, "{}"); return parse(() => original);', false, true],
    ['return Function.prototype.call.call(JSON.parse, null, "{}", () => original);', false, true],
    [
      'const JSON = { parse(_text, _fn) { return {}; } }; return JSON.parse.call(null, "{}", () => original);',
      false,
      false,
    ],
    ['return Reflect.construct(JSON.parse, ["{}", () => original]);', false, false],
    ['return JSON.parse.apply(null, null);', false, false],
    ['return JSON.parse.apply(null, undefined);', false, false],
    ['return Reflect.apply(JSON.parse, null, ...lists);', false, true],
    ['const parse = JSON.parse; return parse.call(...args);', false, true],
    ['return Reflect.apply(JSON.parse, null, ["invalid", () => original], original);', true, false],
    [
      'const args = ["{}", () => ({})]; args[1] = () => original; return JSON.parse.apply(null, args);',
      false,
      true,
    ],
    ['return JSON.parse("0", (_k, _v, context = original) => context);', false, false],
    ['return JSON.parse("{}", (_k, _v, context = original) => context);', false, false],
    ['return JSON.parse("0", (_k, _v, { source = original }) => source);', false, false],
    ['return JSON.parse("{}", (_k, _v, { source = original }) => source);', false, true],
    ['return JSON.parse("0", (_k, _v, { absent = original }) => absent);', false, true],
    ['return JSON.parse("0", (_k, _v, _c, missing = original) => missing);', false, true],
    ['return JSON.parse(...["0", (_k, value = original) => value]);', false, false],
    ['return JSON.parse(...["invalid", () => original]);', false, false],
    [
      'const args = ["false", (_k, value = original) => value]; return JSON.parse(...args);',
      false,
      false,
    ],
    ['return JSON.parse(...[...["null"]], (_k, value = original) => value);', false, false],
    ['return JSON.parse(...["invalid"], ...original);', false, false],
    ['return JSON.parse(...original, "invalid", () => ({}));', false, true],
    ['return JSON.parse(original);', false, false],
    ['return JSON.parse(original, null);', false, false],
    ['return JSON.parse(original, undefined);', false, false],
    ['return JSON.parse("{}", () => original);', false, true],
    ['const restore = () => original; return JSON.parse("{}", restore);', false, true],
    ['return JSON.parse("{}", () => ({ child: original }));', false, false],
    ['return JSON.parse("{}", () => ({ child: original }));', true, true],
    ['return JSON.parse(original, (key, value) => value);', true, false],
    ['return JSON.parse("{}", function() { return this; });', false, false],
    ['return JSON.parse("{}", original);', false, true],
    ['return JSON.parse("invalid", () => original);', false, false],
    ['return JSON.parse(...["{}", () => original]);', false, true],
    ['return JSON.parse(...original);', false, true],
    ['return JSON.parse("{}", (_key, _value, _context, extra = original) => extra);', false, true],
    ['return JSON.parse("0", (key = original) => key);', false, false],
    ['return JSON.parse("{}", async () => original);', false, false],
    [
      `${lookup} class Box { ${accessor} } Reflect.set(Lookup, "slot", original, Box); return Box.slot;`,
      false,
      false,
    ],
    [
      `${lookup} class Box { ${accessor} } Reflect.set(Lookup, "slot", original, Box); return Box.saved;`,
      false,
      false,
    ],
    [
      `${lookup} class Box { static get slot() { return {}; } } Reflect.set(Lookup, "slot", original, Box); return Box.slot;`,
      false,
      false,
    ],
    [
      `${lookup} class Box { static accessor slot = {}; } Reflect.set(Lookup, "slot", original, Box); return Box.slot;`,
      false,
      false,
    ],
    [
      `${lookup} class ChildLookup extends Lookup {} class Box { ${accessor} } Reflect.set(ChildLookup, "slot", original, Box); return Box.slot;`,
      false,
      false,
    ],
    [
      `class Empty {} class Box { ${accessor} } Reflect.set(Empty, "slot", original, Box); return Box.slot;`,
      false,
      false,
    ],
    [
      `${lookup} class Base { ${accessor} } class Box extends Base {} Reflect.set(Lookup, "slot", original, Box); return Box.slot;`,
      false,
      true,
    ],
    [
      `${lookup} class Box { static slot = {}; } Reflect.set(Lookup, "slot", original, Box); return Box.slot;`,
      false,
      true,
    ],
    [
      'class Box { static accessor slot = {}; } const lookup = Box; Reflect.set(lookup, "slot", original, Box); return Box.slot;',
      false,
      true,
    ],
    [
      `class Lookup { ${accessor} } class Box { ${accessor} } Reflect.set(Lookup, "slot", original, Box); return Box.saved;`,
      false,
      true,
    ],
  ] as const)('traces %s (deep %s)', (body, deep, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'native-origin.ts',
      `export function outer(original) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, deep, native)).toBe(expected);
  });
});

describe('writes from static generator iteration', () => {
  const box = `class Box { static item = {}; static *values(v) { this.item = v; yield 0; } }`;
  const afterYield = `class Box { static item = {}; static *values(v) { yield 0; this.item = v; } }`;

  it.each([
    [
      box,
      'const holder = { iterator: Box.values(original) }; [...holder.iterator]; return Box.item;',
      true,
    ],
    [
      box,
      'const holder = { slots: [Box.values(original)] }; Array.from(holder.slots[0]); return Box.item;',
      true,
    ],
    [
      box,
      'const holder = { iterator: Box.values({}) }; holder.iterator = Box.values(original); holder.iterator.next(); return Box.item;',
      true,
    ],
    [
      box,
      'const holder = { iterator: Box.values(original) }; holder.iterator = Box.values({}); [...holder.iterator]; return Box.item;',
      false,
    ],
    [
      box,
      'const holder = { iterator: Box.values(original), other: Box.values({}) }; [...holder.other]; return Box.item;',
      false,
    ],
    [
      box,
      'const holder = { iterator: Box.values(original) }; const saved = holder.iterator; holder.iterator = Box.values({}); [...saved]; return Box.item;',
      true,
    ],
    [
      box,
      'const holder = { iterator: Box.values({}) }; const saved = holder.iterator; holder.iterator = Box.values(original); [...saved]; return Box.item;',
      false,
    ],
    [box, 'const holder = { iterator: Box.values(original) }; return Box.item;', false],
    [
      afterYield,
      'const holder = { iterator: Box.values(original) }; holder.iterator.next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'const holder = { iterator: Box.values(original) }; holder.iterator.next(); holder.iterator.next(); return Box.item;',
      true,
    ],
    [
      box,
      'const holder = { a: Box.values(original), b: Box.values({}) }; [...holder[key]]; return Box.item;',
      true,
    ],
    [
      box,
      'const holder = {}; holder.iterator = Box.values(original); [...holder[key]]; return Box.item;',
      true,
    ],
    [
      box,
      'const holder = { iterator: Box.values(original) }; holder.iterator = Box.values({}); [...holder[key]]; return Box.item;',
      false,
    ],
    [
      box,
      "const holder = { a: Box.values(original), b: Box.values({}) }; const quiet = 'b'; [...holder[quiet]]; return Box.item;",
      false,
    ],
    [
      afterYield,
      'const holder = [(Box.values(original))]; holder[0].next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'const holder = { it: Box.values(original) }; advance(holder.it); holder.it.next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      "const holder = { it: Box.values(original), label: 'items' }; const label = holder.label; holder.it.next(); return Box.item;",
      false,
    ],
    [
      afterYield,
      'const holder = { inner: { it: Box.values(original), tag: 1 } }; use(holder.inner.tag); holder.inner.it.next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      "const holder = [Box.values(original), 'items']; const label = holder[1]; holder[0].next(); return Box.item;",
      false,
    ],
    [
      afterYield,
      'const holder = { it: Box.values(original), get label() { this.it.next(); return 1; } }; const label = holder.label; holder.it.next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      'const holder = { it: Box.values(original), step() { this.it.next(); } }; holder.step(); holder.it.next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      'const holder = { it: Box.values(original), label: 0 }; advance(holder); holder.it.next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      "const holder = { it: Box.values(original), label: 'items' }; const label = holder.label; holder.it.next(); holder.it.next(); return Box.item;",
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [, Box.values(original)]; slots[1] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values(original)]; slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original), ...extra]; slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [...extra, Box.values(original)]; slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; if (flag) slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values({})]; slots[0] = Box.values(original); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = { iterators: [Box.values(original)] }; slots.iterators[0] = Box.values({}); [...slots.iterators[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [...[Box.values(original)]]; slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [box, 'const slots = [, ...[Box.values(original)]]; [...slots[index]]; return Box.item;', true],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; slots.reverse(); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; const same = slots; same.sort(compare); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; Array.prototype.reverse.call(slots); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const holder = { slots: [Box.values(original), Box.values({})] }; holder.slots.reverse(); holder.slots[0] = Box.values({}); [...holder.slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots.unshift(Box.values({})); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values({}), Box.values({})]; slots[0] = Box.values(original); slots.reverse(); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; slots[0] = Box.values({}); slots.reverse(); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; const other = []; other.reverse(); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; slots[0] = Box.values({}); [...slots[index]]; slots.reverse(); return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; if (false) slots.reverse(); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      afterYield,
      "const holder = { it: Box.values(original), label: 0 }; const key = 'label'; use(holder[key]); holder.it.next(); return Box.item;",
      false,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots.shift(); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots.shift(); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; slots.shift(); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values({}), Box.values(original)]; slots.shift(); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; const same = slots; same.shift(); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original)]; Array.prototype.shift.call(slots); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots.splice(0, 1); slots[0] = Box.values({}); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values({}), Box.values(original)]; slots.splice(0, 1); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; if (flag) slots.shift(); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots.shift = () => {}; slots.shift(); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; if (flag) slots.shift = () => {}; slots.shift(); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots[0] = Box.values({}); slots.shift(); slots[0] = Box.values(original); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots.pop(); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; slots.pop(); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; slots.reverse(); slots.pop(); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots.splice(-1, 1, Box.values({})); [...slots[index]]; return Box.item;',
      false,
    ],
    [
      box,
      'const slots = [Box.values({})]; slots.splice(0, 1, Box.values(original)); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original), Box.values({})]; slots.splice(offset, 1); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; slots.shift(); slots.unshift(Box.values(original)); [...slots[index]]; return Box.item;',
      true,
    ],
    [
      box,
      'const slots = [Box.values(original)]; hold(slots); slots.shift(); [...slots[index]]; return Box.item;',
      true,
    ],
    [box, 'let iterator = Box.values(original); [...iterator]; return Box.item;', true],
    [
      box,
      'let iterator; iterator = Box.values(original); Array.from(iterator); return Box.item;',
      true,
    ],
    [
      box,
      'let iterator = Box.values({}); if (flag) iterator = Box.values(original); [...iterator]; return Box.item;',
      true,
    ],
    [
      box,
      'let iterator = Box.values(original); iterator = Box.values({}); [...iterator]; return Box.item;',
      false,
    ],
    [
      box,
      'let iterator = Box.values(original); const saved = iterator; iterator = Box.values({}); [...saved]; return Box.item;',
      true,
    ],
    [
      box,
      'let iterator = Box.values({}); const saved = iterator; iterator = Box.values(original); [...saved]; return Box.item;',
      false,
    ],
    [
      box,
      'let iterator = Box.values({}); [...iterator]; iterator = Box.values(original); return Box.item;',
      false,
    ],
    [
      box,
      'let iterator = Box.values(original); const saved = Box.item; [...iterator]; return saved;',
      false,
    ],
    [afterYield, 'let iterator = Box.values(original); iterator.next(); return Box.item;', false],
    [
      afterYield,
      'let iterator = Box.values(original); iterator.next(); iterator.next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      'let iterator = Box.values(original); advance(iterator); iterator.next(); return Box.item;',
      true,
    ],
    [
      box,
      'function* run() { Box.values(original).next(); } let iterator = run(); [...iterator]; return Box.item;',
      true,
    ],
    [
      afterYield,
      'let iterator; iterator = Box.values(original); iterator.next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'let iterator = Box.values({}); iterator.next(); iterator = Box.values(original); iterator.next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'let iterator = Box.values(original); iterator.next(); const saved = Box.item; iterator = Box.values({}); return saved;',
      false,
    ],
    [
      afterYield,
      'function* run() { let iterator = Box.values(original); yield* iterator; } run().next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'let iterator; function advance() { iterator.next(); } iterator = Box.values(original); advance(); iterator.next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      'let iterator = Box.values(original), step = iterator.next(); iterator.next(); return Box.item;',
      true,
    ],
    [box, 'for (const value of Box.values(original)) {} return Box.item;', true],
    [
      box,
      'const it = Box.values(original); const alias = it; alias.next(); return Box.item;',
      true,
    ],
    [
      box,
      'const it = Box.values(original); const value = Box.item; it.next(); return value;',
      false,
    ],
    [box, 'const it = Box.values(original); return Box.item;', false],
    [box, 'const [first] = Box.values(original); return Box.item;', true],
    [box, 'const [] = Box.values(original); return Box.item;', false],
    [box, 'const list = Array.from(Box.values(original)); return Box.item;', true],
    [box, 'const set = new Set(Box.values(original)); return Box.item;', true],
    [box, 'function* run() { yield* Box.values(original); } [...run()]; return Box.item;', true],
    [box, 'function* run() { yield* Box.values(original); } run(); return Box.item;', false],
    [box, 'function* run() { yield Box.values(original); } [...run()]; return Box.item;', false],
    [
      box,
      'function* run() { yield* Box.values(original); } const it = run(); it.next(); return Box.item;',
      true,
    ],
    [
      box,
      'function* run() { yield 0; yield* Box.values(original); } run().next(); return Box.item;',
      false,
    ],
    [
      box,
      'function* run() { yield 0; yield* Box.values(original); } [...run()]; return Box.item;',
      true,
    ],
    [
      box,
      'function* run() { yield* Box.values(original); } function* forward() { yield* run(); } Array.from(forward()); return Box.item;',
      true,
    ],
    [
      box,
      'function* run() { yield* Box.values(original); } const before = Box.item; [...run()]; return before;',
      false,
    ],
    [
      box,
      'function* run() { if (false) yield* Box.values(original); } [...run()]; return Box.item;',
      false,
    ],
    [
      box,
      'class Child extends Box {} function* run() { yield* Child.values(original); } [...run()]; return Child.item;',
      true,
    ],
    [
      box,
      'class Child extends Box {} function* run() { yield* Child.values(original); } [...run()]; return Box.item;',
      false,
    ],
    [
      box,
      'class Runner { static *run() { yield* Box.values(original); } } [...Runner.run()]; return Box.item;',
      true,
    ],
    [
      box,
      'function* run() { const it = Box.values(original); yield* it; } new Uint8Array(run()); return Box.item;',
      true,
    ],
    [
      afterYield,
      'function* run() { yield* Box.values(original); } run().next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'function* run() { yield* Box.values(original); } const it = run(); it.next(); const saved = Box.item; it.next(); return saved;',
      false,
    ],
    [
      afterYield,
      'function* run() { yield* Box.values(original); } const it = run(); it.next(); it.next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      'function* run() { yield* Box.values(original); } function* outerIt() { yield* run(); } outerIt().next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'class Runner { static *run() { yield* Box.values(original); } } Runner.run().next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'function* run() { const it = Box.values(original); yield* it; } run().next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'function* run() { const it = Box.values(original); const next = it; const saved = next; yield* saved; } run().next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'function* run() { const it = Box.values(original); yield* it; advance(it); } run().next(); return Box.item;',
      false,
    ],
    [
      afterYield,
      'function* run() { const it = Box.values(original); it.next(); yield* it; } run().next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      'function* run() { const it = Box.values(original); const alias = it; alias.next(); yield* it; } run().next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      'function* run() { const it = Box.values(original); advance(it); yield* it; } run().next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      'function* run() { const it = Box.values(original); yield* it; } const it = run(); it.next(); it.next(); return Box.item;',
      true,
    ],
    [
      afterYield,
      'class Runner { static *run() { const it = Box.values(original); yield* it; } } Runner.run().next(); return Box.item;',
      false,
    ],
    [
      'class Box { static item = {}; static store(value) { this.item = value; } }',
      'function* inner() { yield 0; Box.store(original); } function* run() { const it = inner(); yield* it; } run().next(); return Box.item;',
      false,
    ],
    [box, 'new Uint8Array(Box.values(original)); return Box.item;', true],
    [box, 'const it = Box.values(original); new Uint8Array(...[it]); return Box.item;', true],
    [box, 'const it = Box.values(original); new Uint8Array(0, it); return Box.item;', false],
    [box, 'new globalThis.Float32Array(Box.values(original)); return Box.item;', true],
    [
      box,
      'const Bytes = Uint8ClampedArray; new Bytes(Box.values(original)); return Box.item;',
      true,
    ],
    [
      box.replace('yield 0;', 'yield 0n;'),
      'new BigInt64Array(Box.values(original)); return Box.item;',
      true,
    ],
    [afterYield, 'new Int32Array(Box.values(original)); return Box.item;', true],
    [box, 'Uint16Array.from(Box.values(original)); return Box.item;', true],
    [box, 'const Words = Uint16Array; Words.from(Box.values(original)); return Box.item;', true],
    [
      box,
      'const Uint8Array = class {}; new Uint8Array(Box.values(original)); return Box.item;',
      false,
    ],
    [box, 'Uint8Array.of(Box.values(original)); return Box.item;', false],
    [
      box,
      'const bytes = Uint8Array.from; try { bytes(Box.values(original)); } catch {} return Box.item;',
      false,
    ],
    [box, 'new Array(Box.values(original)); return Box.item;', false],
    [box, 'class Child extends Box {} Child.values(original).next(); return Child.item;', true],
    [box, 'class Child extends Box {} Child.values(original).next(); return Box.item;', false],
    [box, 'for (const value of Box.values({})) {} return Box.item;', false],
    [box, 'function unused() { Box.values(original).next(); } return Box.item;', false],
    [afterYield, 'Box.values(original).next(); return Box.item;', false],
    [afterYield, 'const it = Box.values(original); it.next(); it.next(); return Box.item;', true],
    [afterYield, 'const all = [...Box.values(original)]; return Box.item;', true],
    [
      'class Box { static item = {}; static *values(v = (this.item = original)) {} }',
      'Box.values(); return Box.item;',
      true,
    ],
    [
      'class Box { static item = {}; static *values(v) { this.item = v; } static run(v) { for (const x of this.values(v)) {} } }',
      'Box.run(original); return Box.item;',
      true,
    ],
  ] as const)('%s %s', (definition, observation, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'static-generator-writes.ts',
      `export function outer(original) { ${definition} ${observation} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('static receiver lookup, observation and supplied inputs', () => {
  const setter = 'class Base { static set slot(v) {} }';
  const stored =
    'class Box { static saved = {}; static store(v) { this.saved = v; } static get value() { return this.saved; } }';

  it.each([
    [
      'heritage uses enclosing this',
      `class Box { static saved = {}; static choose(v) { this.saved = v; return class {}; }
        static run(v) { class Inner extends this.choose(v) {} } } Box.run(original); return Box.saved;`,
      true,
    ],
    [
      'nested method owns its receiver',
      `class Box { static saved = {}; static choose(v) { this.saved = v; }
        static run(v) { class Inner { static choose(x) {} static test() { this.choose(v); } } Inner.test(); } }
        Box.run(original); return Box.saved;`,
      false,
    ],
    [
      'reflected lookup setter consumes raw input',
      `${setter} class Other { static slot = {}; }
      Reflect.set(Base, 'slot', original, Other); return Other.slot;`,
      false,
    ],
    [
      'reflected data lookup stores its input',
      `class Base { static slot = {}; } class Other { static slot = {}; }
      Reflect.set(Base, 'slot', original, Other); return Other.slot;`,
      true,
    ],
    [
      'setter runs after the earlier pattern target',
      `class Box { static saved = {}; static set slot(v) { this.saved = v; } }
      let first, tmp; [tmp = (first = Box.saved), Box.slot] = [undefined, original]; return first;`,
      false,
    ],
    [
      'setter runs before the later pattern target',
      `class Box { static saved = {}; static set slot(v) { this.saved = v; } }
      let later, tmp; [Box.slot, tmp = (later = Box.saved)] = [original, undefined]; return later;`,
      true,
    ],
    [
      'getter observes the backing field before a later write',
      `${stored} const early = Box.value; Box.store(original); return early;`,
      false,
    ],
    [
      'getter observes the backing field after a write',
      `${stored} Box.store(original); return Box.value;`,
      true,
    ],
    [
      'a getter returning a previously captured slot keeps its capture point',
      `${stored} const captured = Box.saved; Box.store(original);
      class Wrapper { static get result() { return captured; } } return Wrapper.result;`,
      false,
    ],
    [
      'a getter retains a slot captured after a write',
      `${stored} Box.store(original); const captured = Box.saved;
      class Wrapper { static get result() { return captured; } } return Wrapper.result;`,
      true,
    ],
    [
      'one getter body retains two different observations',
      `${stored} const early = Box.value; Box.store(original);
      const later = Box.value; return flag ? early : later;`,
      true,
    ],
    [
      'inherited getter observes subclass at the original read',
      `${stored} class Child extends Box {}
      const early = Child.value; Child.store(original); return early;`,
      false,
    ],
    [
      'object formal projects a fresh selected field',
      `class Box { static saved = {}; static store({ item }) { this.saved = item; } }
      Box.store({ item: 0, other: original }); return Box.saved;`,
      false,
    ],
    [
      'object formal selects its supplied input',
      `class Box { static saved = {}; static store({ item }) { this.saved = item; } }
      Box.store({ item: original }); return Box.saved;`,
      true,
    ],
    [
      'array formal projects the correct slot',
      `class Box { static saved = {}; static store([, item]) { this.saved = item; } }
      Box.store([original, {}]); return Box.saved;`,
      false,
    ],
    [
      'binding fallback is retained on omission',
      `class Box { static saved = {}; static store({ item = original }) { this.saved = item; } }
      Box.store({}); return Box.saved;`,
      true,
    ],
    [
      'super method writes to subclass',
      `${stored} class Child extends Box { static run(v) { super.store(v); } }
      Child.run(original); return Child.saved;`,
      true,
    ],
    [
      'super method keeps actual receiver on inherited entry',
      `${stored} class Child extends Box { static run(v) { super.store(v); } }
      class Grand extends Child {} Grand.run(original); return Grand.saved;`,
      true,
    ],
    [
      'super method leaves lexical base untouched',
      `${stored} class Child extends Box { static run(v) { super.store(v); } }
      Child.run(original); return Box.saved;`,
      false,
    ],
    [
      'mixed defaulted frames retain a reachable nested call',
      `class Box { static saved = {}; static store(v) { this.saved = v; }
      static relay(v = this.store(original)) {} static run() { if (flag) this.relay(); else this.relay(0); } }
      Box.run(); return Box.saved;`,
      true,
    ],
    [
      'two supplied frames keep a nested forwarded input',
      `class Box { static saved = {}; static store(v) { this.saved = v; }
      static relay(v) { this.store(v); } static run() { this.relay(original); this.relay({}); } }
      Box.run(); return Box.saved;`,
      true,
    ],
  ] as const)('%s', (_what, body, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'static-reads-and-inputs.ts',
      `export function outer(original, flag) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('receiver writes through lexical static helpers', () => {
  it.each([
    [
      'const run = (v) => { this.item = v; }; run.call({}, arg);',
      'Box.start(original); return Box.item;',
      true,
    ],
    [
      'const run = (v = original) => { this.item = v; }; Reflect.apply(run, {}, [{}]);',
      'Box.start({}); return Box.item;',
      false,
    ],
    [
      'const run = () => { this.item = original; }; run();',
      'Box.start({}); return Box.item;',
      true,
    ],
    ['const run = () => { this.item = original; };', 'Box.start({}); return Box.item;', false],
    ['const run = () => { this.item = original; }; run();', 'return Box.item;', false],
    [
      'const run = (v) => { this.item = v; }; run(arg);',
      'Box.start(original); return Box.item;',
      true,
    ],
    ['const run = (v) => { this.item = v; }; run(arg);', 'Box.start({}); return Box.item;', false],
    [
      'const run = (v = original) => { this.item = v; }; run();',
      'Box.start({}); return Box.item;',
      true,
    ],
    [
      'const run = (v = original) => { this.item = v; }; run({});',
      'Box.start({}); return Box.item;',
      false,
    ],
    [
      'const run = () => { this.item = original; }; const relay = () => run(); relay();',
      'Box.start({}); return Box.item;',
      true,
    ],
    [
      'const run = async () => { await tick(); this.item = original; }; run();',
      'Box.start({}); return Box.item;',
      false,
    ],
    [
      'function run() { this.item = original; } run.call({});',
      'Box.start({}); return Box.item;',
      false,
    ],
    [
      'const run = () => { this.item = original; }; run();',
      'class Child extends Box {} Child.start({}); return Box.item;',
      false,
    ],
    [
      'const run = () => { this.item = original; }; run();',
      'class Child extends Box {} Child.start({}); return Child.item;',
      true,
    ],
  ] as const)('tracks %s at %s', (body, use, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'lexical-static.ts',
      `export function outer(original) { class Box { static item = {}; static start(arg) { ${body} } } ${use} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('writes through an invoked static setter', () => {
  const captured =
    'class Box { static payload = {}; static set item(value) { this.payload = original; } }';
  const passed =
    'class Box { static payload = {}; static set item(value) { this.payload = value; } }';

  it.each([
    {
      what: 'present data skips setter fallback',
      body: `${passed} ({ x: Box.item = original } = { x: {} }); return Box.payload;`,
      expected: false,
    },
    {
      what: 'missing data selects setter fallback',
      body: `${passed} ({ x: Box.item = original } = {}); return Box.payload;`,
      expected: true,
    },
    {
      what: 'explicit undefined selects setter fallback',
      body: `${passed} ({ x: Box.item = original } = { x: undefined }); return Box.payload;`,
      expected: true,
    },
    {
      what: 'null skips setter fallback',
      body: `${passed} ({ x: Box.item = original } = { x: null }); return Box.payload;`,
      expected: false,
    },
    {
      what: 'unknown data keeps setter fallback',
      body: `${passed} ({ x: Box.item = original } = external); return Box.payload;`,
      expected: true,
    },
    {
      what: 'present array element skips setter fallback',
      body: `${passed} ([Box.item = original] = [{}]); return Box.payload;`,
      expected: false,
    },
    {
      what: 'missing array element selects setter fallback',
      body: `${passed} ([Box.item = original] = []); return Box.payload;`,
      expected: true,
    },
    {
      what: 'retains a captured write from a direct assignment',
      body: `${captured} Box.item = {}; return Box.payload;`,
    },
    {
      what: 'retains the input handed to the setter',
      body: `${passed} Box.item = original; return Box.payload;`,
    },
    {
      what: 'retains a static setter paired with a getter',
      body: `class Box { static payload = {}; static set item(value) { this.payload = value; }
        static get item() { return this.payload; } } Box.item = original; return Box.payload;`,
    },
    {
      what: 'keeps a fresh setter input separate',
      body: `${passed} Box.item = {}; return Box.payload;`,
      expected: false,
    },
    {
      what: 'attributes the write to the actual subclass',
      body: `${captured} class Child extends Box {} Child.item = {}; return Child.payload;`,
    },
    {
      what: 'keeps the declaring class separate from the subclass write',
      body: `${captured} class Child extends Box {} Child.item = {}; return Box.payload;`,
      expected: false,
    },
    {
      what: 'uses the overriding static setter on the subclass',
      body: `${captured} class Child extends Box { static set item(value) {} } Child.item = {}; return Child.payload;`,
      expected: false,
    },
    {
      what: 'keeps a declared data field ahead of an inherited setter',
      body: `${captured} class Child extends Box { static item = {}; } Child.item = {}; return Child.payload;`,
      expected: false,
    },
    {
      what: 'keeps a declared getter ahead of an inherited setter',
      body: `${captured} class Child extends Box { static get item() { return {}; } } Child.item = {}; return Child.payload;`,
      expected: false,
    },
    {
      what: 'keeps an uncalled static setter deferred',
      body: `${captured} return Box.payload;`,
      expected: false,
    },
    {
      what: 'keeps a snapshot before assignment separate',
      body: `${captured} const snapshot = Box.payload; Box.item = {}; return snapshot;`,
      expected: false,
    },
    {
      what: 'follows a setter called from a reached method',
      body: `class Box { static payload = {}; static set item(v) { this.payload = v; }
        static run(v) { this.item = v; } } Box.run(original); return Box.payload;`,
    },
    {
      what: 'runs a setter even when the argument forwarded to it was omitted',
      body: `class Box { static payload = {}; static set item(v) { this.payload = original; }
        static run(v) { this.item = v; } } Box.run(); return Box.payload;`,
    },
    {
      what: 'keeps an omitted forwarded setter input separate',
      body: `class Box { static payload = {}; static set item(v) { this.payload = v; }
        static run(v) { this.item = v; } } Box.run(); return Box.payload;`,
      expected: false,
    },
    {
      what: 'runs a nested call from a setter',
      body: `class Box { static payload = {}; static install(v) { this.payload = v; }
        static set item(v) { this.install(v); } } Box.item = original; return Box.payload;`,
    },
    {
      what: 'uses the receiver passed to Reflect.set',
      body: `${passed} class Other { static payload = {}; }
        Reflect.set(Box, 'item', original, Other); return Other.payload;`,
    },
    {
      what: 'follows a setter entered by Object.assign',
      body: `${passed} Object.assign(Box, { item: original }); return Box.payload;`,
    },
    {
      what: 'keeps an own-property definition out of setter dispatch',
      body: `${captured} Object.defineProperty(Box, 'item', { value: original }); return Box.payload;`,
      expected: false,
    },
    {
      what: 'keeps the ignored input out of a setter-only read',
      body: `${captured} Box.item = original; return Box.item;`,
      expected: false,
    },
    {
      what: 'keeps a data write made after deleting a static accessor',
      body: `${captured} delete Box.item; Box.item = original; return Box.item;`,
    },
    {
      what: 'keeps a data write after replacing an accessor',
      body: `${captured} Object.defineProperty(Box, 'item', { value: {}, writable: true }); Box.item = original; return Box.item;`,
    },
    {
      what: 'still follows ordinary static data storage',
      body: 'class Box { static payload = {}; } Box.payload = original; return Box.payload;',
    },
  ])('$what', ({ body, expected = true }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'static-setter-writes.ts',
      `export function outer(original) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('invocation inputs for nested static writes', () => {
  const argumentDefault = `class Box { static item = {};
    static install() { this.item = original; }
    static setup(input = Box.install()) {} }`;
  const memberDefault = `class Box { static item = {};
    static install() { this.item = original; }
    static setup({ input = this.install() }) {} }`;
  const forwarded = `class Box { static item = {};
    static setup(input) { this.install(input); }
    static install(input) { this.item = input; } }`;
  const forwardedDefault = `class Box { static item = {};
    static setup(input, selected = input) { const alias = selected; this.install(alias); }
    static install(input) { this.commit(input); }
    static commit(input) { this.item = input; } }`;

  it.each([
    ['an omitted parameter default', argumentDefault, 'Box.setup()', true],
    ['a supplied argument bypassing the default', argumentDefault, 'Box.setup({})', false],
    ['a normalized omitted apply argument', argumentDefault, 'Box.setup.apply(Box, [])', true],
    ['a normalized supplied call argument', argumentDefault, 'Box.setup.call(Box, {})', false],
    ['an omitted object binding property', memberDefault, 'Box.setup({})', true],
    ['a supplied object binding property', memberDefault, 'Box.setup({ input: {} })', false],
    ['a forwarded input', forwarded, 'Box.setup(original)', true],
    ['a fresh forwarded input', forwarded, 'Box.setup({})', false],
    [
      'a captured actual through a forwarded default',
      forwardedDefault,
      'Box.setup(original)',
      true,
    ],
    ['a fresh actual through a forwarded default', forwardedDefault, 'Box.setup({})', false],
  ])('traces %s', (_what, declaration, invoke, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'nested-static-inputs.ts',
      `export function outer(original) { ${declaration} ${invoke}; return Box.item; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('native collection mutations retained by direct origin reads', () => {
  it.each([
    {
      body: 'const items = [{}]; const count = items.length; if (flag) items.splice = external; const trim = items.splice.bind(items); trim(original, count); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = [{}]; const count = items.length; items.splice = function () {}; const trim = items.splice.bind(items); trim(original, count); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = [{}]; const count = items.length; const trim = items.splice.bind(items); trim(original, count); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = [{}]; const count = items["length"]; const trim = items.splice.bind(items); trim(count, original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = [{}]; const count = (items).length; const fill = items.fill.bind(items); fill({}, original, count); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = new Array(2); const count = items.length; const trim = items.splice.bind(items); trim(0, count, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = [{}]; const count = items.length; items.splice(original, count); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = [{}]; const count = items.length; expose(items); const trim = items.splice.bind(items); trim(original, count); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = [{}]; const count = items.length; items.splice = function (start) { this[0] = start; }; const trim = items.splice.bind(items); trim(original, count); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = [{}]; const count = items.length; items.splice = function (unused, start) { this[0] = start; }; const trim = items.splice.bind(items, original); trim(count); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = [{}]; const count = items.length; items.splice = function (unused, start) { this[0] = start; }; const trim = items.splice.bind(items, count); trim.call(null, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = [{}]; items.splice = function () { this[0] = original; }; const trim = items.splice.bind(items); trim(); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = [{}]; items.splice = function (start) { return; this[0] = start; }; const trim = items.splice.bind(items); trim(original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = [{}]; items.splice = function (start = original) { this[0] = start; }; const trim = items.splice.bind(items); trim(); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = [{}]; items.splice = function (start = original) { this[0] = start; }; const trim = items.splice.bind(items); trim({}); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = [{}]; items[unknown]; const trim = items.splice.bind(items); trim(original, 0); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = new Set(); const put = items.add.bind(items); put({}, original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = new Set(); expose(items); const put = items.add.bind(items); put({}, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = [{}]; expose(items); items.fill({}, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = new Set(); expose(items); items.add({}, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = new Set(); const alias = items; items = new Set(); alias.add(original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = new Set(); const alias = items; items = new Set(); alias.add(original); return alias;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = new Set(); items = { add() {} }; items.add(original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = new Set(); items.delete(original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = new Set(); items.add(original); return items;',
      deep: true,
      expected: true,
    },
    { body: 'let items = new Set(); items.add(original); return items;', expected: false },
    {
      body: 'let items; items = new Set(); items.add(original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = new Map(); items.set(original, {}); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = new WeakMap(); items.set({}, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'var items = new WeakSet(); items.add(original); return items;',
      deep: true,
      expected: true,
    },
    { body: 'let items = []; items.push(original); return items;', deep: true, expected: true },
    { body: 'let items = [{}]; items.fill(original); return items;', deep: true, expected: true },
    {
      body: 'let items = [{}]; items.fill({}, original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = []; items.splice(0, 0, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = []; items.splice(0, original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = new Set(); const alias = items; alias.add(original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = new Set(); const save = items.add.bind(items); save(original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = new Set(); if (flag) items = { add() {} }; items.add(original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'let items = new Set(); items.add(original); items = new Set(); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = new Set(); items.add = () => {}; items.add(original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = { add() {} }; items.add(original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'class Set { add() {} } let items = new Set(); items.add(original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = new Set(); items.add({}, original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'let items = new Map(); items.set({}, {}, original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'function store(out, value, marker = value.push(original)) { out.push(value); } const items = []; store(items, [], 0); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'function store(out, value, marker = value.push(original)) { out.push(value); } const items = []; store(items, []); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, _ = out.push(original)) {} function relay(out, token) { put(out, token); } const items = []; relay(items, 0); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'function put(out, _ = out.push(original)) {} function relay(out, token) { put(out, token); } const items = []; relay(items); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, { v = out.push(original) }) {} function relay(out, token) { token = {}; put(out, token); } const items = []; relay(items, undefined); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, { v = out.push(original) }) {} function relay(out, token) { token = { v: 1 }; put(out, token); } const items = []; relay(items, undefined); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'function put(out, { v = out.push(original) }) {} function relay(out, token) { token = { v: 1 }; token.v = undefined; put(out, token); } const items = []; relay(items); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, { v = out.push(original) }) {} function relay(out, token) { token = { v: 1 }; const alias = token; alias.v = undefined; put(out, token); } const items = []; relay(items); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, { v = out.push(original) }) {} function relay(out, token) { token = { v: 1 }; put(out, token, token.v = undefined); } const items = []; relay(items); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, { v = out.push(original) }) {} function relay(out, token) { if (flag) token = {}; put(out, token); } const items = []; relay(items, undefined); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, { v = out.push(original) }) {} function relay(out, token) { token = undefined; put(out, token); } const items = []; relay(items, {}); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = []; opaque(items); items.fill({}, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = []; items.fill({}, original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = []; opaque(items); items.splice(0, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = []; items.splice(0, original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = []; const copy = structuredClone(items); Array.prototype.push.call(copy, original); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = []; const copy = structuredClone(items); Array.prototype.push.call(copy, original); return copy;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = [original]; const copy = structuredClone(items); return copy;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = []; const copy = items; Array.prototype.push.call(copy, original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, _ = out.push(original)) {} const items = []; put(items, 0); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'function put(out, _ = out.push(original)) {} const items = []; put(items); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, _ = out.push(original)) {} const items = []; put(items, maybe); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, { v = out.push(original) }) {} const items = []; put(items, { v: 1 }); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'function put(out, value) { Array.prototype.push.call(value, original); out.push(value); } const items = []; put(items, []); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function put(out, value) { out.push(value); } const items = []; put(items, []); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'function put(out, value, spare) { Array.prototype.push.call(spare, original); out.push(value); } const items = []; put(items, [], []); return items;',
      deep: true,
      expected: false,
    },
    {
      body: 'function put(out, value) { out.push(value); } const items = []; const value = []; Array.prototype.push.call(value, original); put(items, value); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'function populate(list) { list.push(original); } const items = []; populate(items); return items[0];',
      expected: true,
    },
    {
      body: 'function populate(list, value) { list.push({ entry: value }); } const items = []; populate(items, original); return items[0];',
      expected: true,
    },
    {
      body: 'function populate(list, value, unused) { list.push(value); } const items = []; populate(items, {}, original); return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list, value = original) { list.push(value); } const items = []; populate(items); return items[0];',
      expected: true,
    },
    {
      body: 'function populate(list, value) { list.push(value); } function relay(list, value) { populate(list, value); } const items = []; relay(items, original); return items[0];',
      expected: true,
    },
    {
      body: 'function populate(list) { list.push(original); } const items = []; return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list) { list.push(original); } const items = []; const sibling = []; populate(sibling); return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list) { list.push(original); } const items = []; const before = items[0]; populate(items); return before;',
      expected: false,
    },
    {
      body: 'function populate(list) { function deferred() { list.push(original); } } const items = []; populate(items); return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list) { Array.prototype.fill.call(list, {}, original); } const items = [{}]; populate(items); return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list) { list.fill({}, original); } const items = [{}]; populate(items); return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list) { list.splice(original, original, {}); } const items = [{}]; populate(items); return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list) { list.fill(original, 0); } const items = [{}]; populate(items); return items[0];',
      expected: true,
    },
    {
      body: 'function populate(list, item) { list.splice(0, 1, item); } const items = [{}]; populate(items, original); return items[0];',
      expected: true,
    },
    {
      body: 'function populate(list) { const alias = list; alias.fill({}, original); } function relay(list) { populate(list); } const items = [{}]; const itemsAlias = items; relay(itemsAlias); return items[0];',
      expected: false,
    },
    {
      body: `function populate(list) { list.fill({}, original); }
        const items = [{}]; const sibling = [];
        sibling.fill = function (_first, start) { this[0] = start; };
        populate(items); return items[0];`,
      expected: false,
    },
    {
      body: `function populate(list) { list.fill({}, original); } const items = [{}];
        items.fill = function (_first, start) { this[0] = start; };
        populate(items); return items[0];`,
      expected: true,
    },
    {
      body: `function populate(list) {
          list.splice = function (_start, count) { this[0] = count; };
          list.splice(0, original);
        } const items = [{}]; populate(items); return items[0];`,
      expected: true,
    },
    {
      body: `function populate(list) { list.fill({}, original); } const items = [{}];
        populate(items, (items.fill = function (_first, start) { this[0] = start; }));
        return items[0];`,
      expected: true,
    },
    {
      body: 'function populate(list) { return; list.push(original); } const items = []; populate(items); return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list) { const outer = [list]; outer.push(original); } const items = []; populate(items); return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list) { if (flag) list.push(original); } const items = []; if (flag) { populate(items); } else return items[0];',
      expected: false,
    },
    {
      body: 'function populate(list) { list.push(original); } const items = []; const alias = items; populate(alias); return items[0];',
      expected: true,
    },
    {
      body: 'const items = []; items.push(original); return items[0];',
      expected: true,
    },
    {
      body: 'const items = []; const alias = items; alias.push(original); return items[0];',
      expected: true,
    },
    {
      body: 'const items = []; const alias = items; items.push(original); return alias[0];',
      expected: true,
    },
    {
      body: 'const items = []; Array.prototype.push.call(items, original); return items[0];',
      expected: true,
    },
    {
      body: 'const items = []; items.push(original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = []; items.push(original); return items;',
      expected: false,
    },
    {
      body: 'const items = []; items.push(original); return items.length;',
      expected: false,
    },
    {
      body: 'const items = []; const before = items[0]; items.push(original); return before;',
      expected: false,
    },
    {
      body: 'const items = []; const sibling = []; sibling.push(original); return items[0];',
      expected: false,
    },
    {
      body: 'const items = [{}]; items.fill({}, original); return items[0];',
      expected: false,
    },
    {
      body: 'const items = []; items.push = () => 0; items.push(original); return items[0];',
      expected: false,
    },
    {
      body: 'const queue = { push() {} }; const items = []; items.push(original); return items[0];',
      expected: true,
    },
    {
      body: 'const items = []; const queue = []; queue.push = () => 0; items.push(original); return items[0];',
      expected: true,
    },
    {
      body: 'const items = []; if (flag) items.push = () => 0; items.push(original); return items[0];',
      expected: true,
    },
    {
      body: 'const items = []; items.push = () => 0; delete items.push; items.push(original); return items[0];',
      expected: true,
    },
    {
      body: 'const items = []; items.push = Array.prototype.push; items.push(original); return items[0];',
      expected: true,
    },
    {
      body: 'const items = [{}]; let target = items; target = []; Array.prototype.push.call(target, original); return items[0];',
      expected: false,
    },
    {
      body: 'const items = []; let target = items; if (flag) target = []; Array.prototype.push.call(target, original); return items[0];',
      expected: true,
    },
    {
      body: 'const items = []; let target = items; const saved = target; target = []; Array.prototype.push.call(saved, original); return items[0];',
      expected: true,
    },
    {
      body: 'let items = []; Array.prototype.push.call(items, original); items = []; return items[0];',
      expected: false,
    },
    {
      body: 'const [items] = [[]]; const alias = items; Array.prototype.push.call(alias, original); return alias;',
      deep: true,
      expected: true,
    },
    {
      body: 'const [items] = [[]]; const alias = items; Array.prototype.push.call(items, original); return alias;',
      deep: true,
      expected: true,
    },
    {
      body: 'const [left, right] = [[], []]; const alias = right; Array.prototype.push.call(left, original); return alias;',
      deep: true,
      expected: false,
    },
    {
      body: 'const items = []; if (flag) { items.push(original); return items; } else { return items; }',
      deep: true,
      expected: true,
    },
    {
      body: 'const items = []; if (flag) { items.push(original); return items; } else { return items; }',
      deep: true,
      answerIndex: 1,
      expected: false,
    },
    {
      body: 'const items = []; if (flag) items.push(original); return items;',
      deep: true,
      expected: true,
    },
    {
      body: `const items = [];
        for (let index = 0; index < 2; index += 1) {
          if (flag) items.push(original); else return items;
        }`,
      deep: true,
      expected: true,
    },
    {
      body: 'const items = []; function deferred() { items.push(original); } return items[0];',
      expected: false,
    },
    {
      body: 'const items = []; if (false) items.push(original); return items[0];',
      expected: false,
    },
    {
      body: `const items = [];
        for (let index = 0; index < 2; index += 1) {
          const before = items[0]; items.push(original); if (index) return before;
        }`,
      expected: true,
    },
  ])('traces $body', ({ body, deep = false, answerIndex = 0, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'direct-collection-origins.ts',
      `function outer(original) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const answer = answersOf(fn)[answerIndex];
    assert(answer !== undefined);

    expect(formalBehind(answer, deep, CALLEES)).toBe(expected);
  });
});

describe('origins retained through multiple call contexts', () => {
  it.each([
    {
      body: "class Box { constructor() { Reflect.set(this, 'item', original); } } return new Box().item;",
      expected: true,
    },
    {
      body: 'class Box { constructor() { this.item = {}; } set item(value) { this.payload = original; } } return new Box().payload;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { this.item = original; } set item(value) {} get item() { return {}; } } return new Box().item;',
      expected: false,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: {} }); } get item() { return original; } } return new Box().item;",
      expected: false,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: {} }); } get item() { return original; } } return Reflect.construct(Box, [], Box).item;",
      expected: false,
    },
    {
      body: "class Box { constructor() { if (flag) Object.defineProperty(this, 'item', { value: {} }); } get item() { return original; } } return new Box().item;",
      expected: true,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'other', { value: {} }); } get item() { return original; } } return new Box().item;",
      expected: true,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: original }); } get item() { return {}; } } return new Box().item;",
      expected: true,
    },
    {
      body: "class Parent { constructor() { Object.defineProperty(this, 'item', { value: {} }); } } class Box extends Parent { get item() { return original; } } return new Box().item;",
      expected: false,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: {} }); } } class Other { get item() { return original; } } return Reflect.construct(Box, [], Other).item;",
      expected: false,
    },
    {
      body: "class Box {} class Other { constructor() { Object.defineProperty(this, 'item', { value: {} }); } get item() { return original; } } return Reflect.construct(Box, [], Other).item;",
      expected: true,
    },
    {
      body: 'class Box { constructor() { Object.defineProperties(this, { item: { value: {} } }); } get item() { return original; } } return new Box().item;',
      expected: false,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: {}, configurable: true }); delete this.item; } get item() { return original; } } return new Box().item;",
      expected: true,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: {}, configurable: true }); } get item() { return original; } } return new Box().item;",
      expected: false,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: {}, configurable: true }); } get item() { return original; } } const box = new Box(); delete box.item; return box.item;",
      expected: true,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: {}, configurable: true }); Object.defineProperty(this, 'item', { value: {} }); delete this.item; } get item() { return original; } } return new Box().item;",
      expected: true,
    },
    {
      body: 'class Base { constructor() { return { item: {} }; } } class Box extends Base { get item() { return original; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Base { constructor() { return { item: {} }; } } class Box extends Base {} class Other { get item() { return original; } } return Reflect.construct(Box, [], Other).item;',
      expected: false,
    },
    {
      body: 'class Box {} class Other { constructor() { return { item: {} }; } get item() { return original; } } return Reflect.construct(Box, [], Other).item;',
      expected: true,
    },
    {
      body: 'class Base { constructor() { if (flag) return { item: {} }; } } class Box extends Base { get item() { return original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Replaced { constructor() { return { item: {} }; } } class Retained {} const Base = flag ? Replaced : Retained; class Box extends Base { get item() { return original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'function Base() { return { item: {} }; } class Box extends Base { get item() { return original; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'function Base() {} class Box extends Base { get item() { return original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'function Replaced() { return { item: {} }; } const Base = flag ? Replaced : loadOptions(); class Box extends Base { get item() { return original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Replacement { constructor() { return { item: {} }; } } class Empty {} function make(Base = Replacement) { class Box extends Base { get item() { return original; } } return new Box().item; } return make(Empty);',
      expected: true,
    },
    {
      body: 'class Replacement { constructor() { return { item: {} }; } } class Empty {} function make(Base = Replacement) { const Actual = Base; class Box extends Actual { get item() { return original; } } return Reflect.construct(Box, []).item; } return make(Empty);',
      expected: true,
    },
    {
      body: 'class Replacement { constructor() { return { item: {} }; } } class Empty {} function make({ Base = Replacement } = {}) { class Box extends Base { get item() { return original; } } return new Box().item; } return make({ Base: Empty });',
      expected: true,
    },
    {
      body: 'class Replacement { constructor() { return { item: {} }; } } const Base = Replacement; class Box extends Base { get item() { return original; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { get item() { return original; } } const { holder: { item } = new Box() } = {}; return item;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return original; } } const { holder: { item } = new Box() } = { holder: { item: {} } }; return item;',
      expected: false,
    },
    {
      body: 'class Box { get data() { return { item: {}, other: original }; } } const { data: { item } } = new Box(); return item;',
      expected: false,
    },
    {
      body: 'class Box { get data() { let result = { item: {} }; result = { item: this.current }; return result; } } const box = new Box(); box.current = original; const { data: { item } } = box; return item;',
      expected: true,
    },
    {
      body: 'class Box { get data() { const result = { item: {} }; result.item = this.current; return result; } } const box = new Box(); box.current = original; const { data: { item } } = box; return item;',
      expected: true,
    },
    {
      body: 'class Box { get data() { const result = { item: {} }; const alias = result; alias.item = this.current; return result; } } const box = new Box(); box.current = original; const { data: { item } } = box; return item;',
      expected: true,
    },
    {
      body: 'class Box { get data() { let result = { item: {} }; result = { item: this.current }; return { nested: result }; } } const box = new Box(); box.current = original; const { data: { nested: { item } } } = box; return item;',
      expected: true,
    },
    {
      body: 'class Box { get data() { const result = { item: {}, other: this.current }; return result; } } const box = new Box(); box.current = original; const { data: { item } } = box; return item;',
      expected: false,
    },
    {
      body: 'class Box { get data() { return { item: {}, other: this.current }; } } const box = new Box(); box.current = original; const { data: { item } } = box; return item;',
      expected: false,
    },
    {
      body: 'class Base { accessor slot = {}; } class Box extends Base {get value(){return super.slot;}} const box = new Box(); box.slot = original; function get(){ return box; } return get().value;',
      expected: true,
    },
    {
      body: 'class Base { accessor slot = {}; } class Box extends Base {get value(){return super.slot;}} const box = new Box(); const got = box.value; box.slot = original; return got;',
      expected: false,
    },
    {
      body: "class Box { get item() { return {}; } } const box = (new Box()); Object.defineProperty(box, 'extra', {value:original}); function get(){return box;} return get().item;",
      expected: false,
    },
    {
      body: "class Box { get item() { return {}; } } const box = (new Box() as Box); function get(){return box;} const got = get().item; Object.defineProperty(box, 'item', {value:original}); return got;",
      expected: false,
    },
    {
      body: "class Box { get item() { return {}; } } const box = (new Box()); Object.defineProperty(box, 'item', {value:original}); function get(){return box;} return get().item;",
      expected: true,
    },
    {
      body: 'class Box { get item() { return original; } } const { item } = new Box(); return item;',
      expected: true,
    },
    {
      body: "class Box { get item() { return original; } } const key = 'item'; const { [key]: held } = new Box(); return held;",
      expected: true,
    },
    {
      body: 'class Box { get item() { return {}; } get other() { return original; } } const { item } = new Box(); return item;',
      expected: false,
    },
    {
      body: 'class Box { get item() { return this.saved; } } const box = new Box(); box.saved = original; const { item } = box; return item;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return this.saved; } } const box = new Box(); const { item } = box; box.saved = original; return item;',
      expected: false,
    },
    {
      body: 'class Box { get item() { return original; } } const { holder: { item } } = { holder: new Box() }; return item;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return original; } } const [{ item }] = [new Box()]; return item;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return original; } } const { ...rest } = new Box(); return rest;',
      expected: false,
    },
    {
      body: 'class Box { get item() { return original; } } function make() { return new Box(); } const { item: answer } = make(); return answer;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return {}; } } let { item } = new Box(); item = original; return item;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return original; } } const { [flag]: item } = new Box(); return item;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return { value: original }; } } const { item: { value } } = new Box(); return value;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return {}; } get other() { return original; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { get item() { return this; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { get item() { return original; } } return new Box();',
      expected: false,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent {} return new Box().item;',
      expected: true,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { get item() { return {}; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { get item() { return original; } } const box = new Box(); const alias = box; return alias.item;',
      expected: true,
    },
    {
      body: 'class View {} class Box { get #item() { return original; } static get result() { return Reflect.construct(Box, [], View).#item; } } return Box.result;',
      expected: true,
    },
    {
      body: 'class Box { get #item() { return {}; } static get result() { return Reflect.construct(Box, [], View).#item; } } class View { get #item() { return original; } } return Box.result;',
      expected: false,
    },
    {
      body: 'class View {} class Parent { constructor() { return {}; } } class Box extends Parent { get #item() { return original; } static get result() { return Reflect.construct(Box, [], View).#item; } } return Box.result;',
      expected: true,
    },
    {
      body: 'class View {} class Box { constructor() { return {}; } get #item() { return original; } static get result() { return Reflect.construct(Box, [], View).#item; } } return Box.result;',
      expected: false,
    },
    {
      body: "class Box { item = 0; constructor() { Reflect.deleteProperty(this, 'item'); } } class View { get item() { return original; } } return Reflect.construct(Box, [], View).item;",
      expected: true,
    },
    {
      body: 'class Parent { item = 0; get item() { return original; } } class Box extends Parent { constructor() { super(); delete this.item; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Parent { item = 0; get item() { return original; } } class Box extends Parent { constructor() { super(); delete this.other; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); const snapshot = box.item; delete box.item; return snapshot;',
      expected: false,
    },
    {
      body: "class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); const alias = box; const snapshot = alias.item; Reflect.deleteProperty(box, 'item'); return snapshot;",
      expected: false,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); reset(); const snapshot = box.item; function reset() { delete box.item; } return snapshot;',
      expected: true,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); let snapshot = {}; for (const pass of [0, 1]) { snapshot = box.item; delete box.item; } return snapshot;',
      expected: true,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); const snapshot = box.item; if (flag) delete box.item; return flag ? box.item : snapshot;',
      expected: true,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function clear(target = {}) { delete target.item; } const choose = () => box; clear(choose()); return box.item;',
      expected: true,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function clear(target = {}) { delete target.item; } const choose = () => box; const snapshot = box.item; clear(choose()); return snapshot;',
      expected: false,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function clear(target = {}) { delete target.other; } const choose = () => box; clear(choose()); return box.item;',
      expected: false,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function clear(target = {}) { delete target.item; } clear(new Box()); return box.item;',
      expected: false,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: {} }); } get item() { return original; } } const box = new Box(); function clear(target = {}) { Reflect.deleteProperty(target, 'item'); } clear(select(box)); return box.item;",
      expected: false,
    },
    {
      body: 'class Box { item = {}; } class View { get item() { return original; } } const box = Reflect.construct(Box, [], View); const snapshot = box.item; delete box.item; return snapshot;',
      expected: false,
    },
    {
      body: 'class Parent { get item() { return original; } } class Box extends Parent { item = 0; } const box = new Box(); const alias = box; delete alias.item; return box.item;',
      expected: true,
    },
    {
      body: 'class Box { item = 0; constructor() { const other = {}; delete other.item; } } class View { get item() { return original; } } return Reflect.construct(Box, [], View).item;',
      expected: false,
    },
    {
      body: 'class Box { item = 0; constructor() { if (false) delete this.item; } } class View { get item() { return original; } } return Reflect.construct(Box, [], View).item;',
      expected: false,
    },
    {
      body: "class Box { constructor() { Object.defineProperty(this, 'item', { value: {} }); } get item() { return original; } } const box = new Box(); Reflect.deleteProperty(box, 'item'); return box.item;",
      expected: false,
    },
    {
      body: 'class Box { get item() { return original; } } return Reflect.construct(Box, []).item;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return original; } } return Reflect.construct(Box, [], Box).item;',
      expected: true,
    },
    {
      body: 'class Box {} class Alternate { get item() { return original; } } return Reflect.construct(Box, [], Alternate).item;',
      expected: true,
    },
    {
      body: 'class Box { get item() { return original; } } class Alternate { get item() { return {}; } } return Reflect.construct(Box, [], Alternate).item;',
      expected: false,
    },
    {
      body: 'class Box {} class Parent { get item() { return original; } } class Alternate extends Parent { item = {}; } return Reflect.construct(Box, [], Alternate).item;',
      expected: true,
    },
    {
      body: 'class Box { item = {}; } class Alternate { get item() { return original; } } return Reflect.construct(Box, [], Alternate).item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { return { item: {} }; } } class Alternate { get item() { return original; } } return Reflect.construct(Box, [], Alternate).item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { return { item: {} }; } get item() { return original; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { static get item() { return original; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { static item = {}; } Box.item.value = original; return Box.item.value;',
      expected: true,
    },
    {
      body: 'class Base { static get item() { return this.peer; } } class Box extends Base { static peer = original; } return Box.item;',
      expected: true,
    },
    {
      body: 'class Base { static peer = original; static get item() { return this.peer; } } class Box extends Base { static peer = {}; } return Box.item;',
      expected: false,
    },
    {
      body: 'class Base { static get item() { return this.peer; } } class Box extends Base { static peer = original; static get read() { return super.item; } } return Box.read;',
      expected: true,
    },
    {
      body: 'class Base { static get item() { return this.peer; } } class A extends Base { static peer = original; } class B extends Base { static peer = {}; } return flag ? A.item : B.item;',
      expected: true,
    },
    {
      body: 'class Base { static slot = {}; static get value() { const pick = () => this.slot; return pick(); } } class Derived extends Base { static slot = original; } return Derived.value;',
      expected: true,
    },
    {
      body: 'class Base { static slot = original; static get value() { const pick = () => this.slot; const relay = () => pick(); return relay(); } } class Derived extends Base { static slot = {}; } return Derived.value;',
      expected: false,
    },
    {
      body: 'class Base { static slot = {}; static get value() { const pick = () => this.slot; return pick(); } } class Filled extends Base { static slot = original; } class Empty extends Base {} return flag ? Filled.value : Empty.value;',
      expected: true,
    },
    {
      body: 'class Base { static slot = {}; static get value() { const pick = () => this.slot; const holder = { pick }; return holder.pick(); } } class Derived extends Base { static slot = original; } return Derived.value;',
      expected: true,
    },
    {
      body: 'class Box { static get item() { return this.item; } } return Box.item;',
      expected: false,
    },
    {
      body: 'class Box { static captured = original; static item = {}; } return Box.item;',
      expected: false,
    },
    {
      body: 'class Box { static captured = original; static item = {}; } return Box[flag];',
      expected: true,
    },
    {
      body: 'class Box { static captured = {}; static item = {}; } Box.captured = original; return Box.item;',
      expected: false,
    },
    {
      body: 'class Base { static item = original; } class Box extends Base { static item = {}; } return Box.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } [Child].forEach((c) => { delete c.item; }); return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } const clear = (c) => { delete c.item; }; [Child].map(clear); return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } const captured = Child.item; [Child].forEach((c) => { delete c.item; }); return captured;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} [Other].forEach((c) => { delete c.item; }); return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } inputs.forEach((c) => { delete c.item; }); return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } [Child].forEach((c) => { delete c.other; }); return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } const clear = (c) => { delete c.item; }; return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } delete choose(Child).item; return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } const snapshot = Child.item; delete Child.item; return snapshot;',
      expected: false,
    },
    {
      body: "class Parent { static item = original; } class Child extends Parent { static item = {}; } const Alias = Child; const snapshot = Alias.item; if (flag) Reflect.deleteProperty(Alias, 'item'); return snapshot;",
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } const snapshot = Child[flag]; delete Child.item; return snapshot;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } reset(); const snapshot = Child.item; function reset() { delete Child.item; } return snapshot;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } let snapshot = {}; for (const pass of [0, 1]) { snapshot = Child.item; delete Child.item; } return snapshot;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } const snapshot = Child.item; delete Child.item; return flag ? Child.item : snapshot;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } function make() { const snapshot = Child.item; delete Child.item; return snapshot; } return flag ? make() : (make(), make());',
      expected: true,
    },
    {
      body: "class Parent { static item = original; } class Child extends Parent { static item = {}; } const remove = Reflect.deleteProperty; remove(Child, 'item'); return Child.item;",
      expected: true,
    },
    {
      body: "class Parent { static item = original; } class Child extends Parent { static item = {}; } const remove = (target, key) => false; remove(Child, 'item'); return Child.item;",
      expected: false,
    },
    {
      body: "class Parent { static item = original; } class Child extends Parent { static item = {}; } const remove = Reflect.deleteProperty; remove(Child, 'other'); return Child.item;",
      expected: false,
    },
    {
      body: "class Parent { static item = original; } class Child extends Parent { static item = {}; } const empty = () => []; Reflect.deleteProperty(...empty(), Child, 'item'); return Child.item;",
      expected: true,
    },
    {
      body: "class Parent { static item = original; } class Child extends Parent { static item = {}; } const keys = () => ['item']; Reflect.deleteProperty(Child, ...keys()); return Child.item;",
      expected: true,
    },
    {
      body: "class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} const empty = () => []; Reflect.deleteProperty(...empty(), Other, 'item'); return Child.item;",
      expected: false,
    },
    {
      body: "class Parent { static item = original; static clear() { Reflect.deleteProperty(this, 'item'); } } class Child extends Parent { static item = {}; } Child.clear(); return Child.item;",
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; static clear() { delete this.item; } } Child.clear(); return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; static clear() { delete this.item; } } class Child extends Parent { static item = {}; static clear() {} } Child.clear(); return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; static clear() { delete this.item; } } class Child extends Parent { static item = {}; } class Other extends Parent {} Other.clear(); return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; static clear() { delete this.item; } } class Child extends Parent { static item = {}; } const snapshot = Child.item; Child.clear(); return snapshot;',
      expected: false,
    },
    {
      body: "class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { Reflect.deleteProperty(target, 'item'); } clear(Child); return Child.item;",
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(first, target = Other) { delete target.item; } clear(0, Child); return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.item; } const snapshot = Child.item; clear(Child); return snapshot;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.item; } clear(Other); return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.item; } const choose = () => Child; clear(choose()); return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.item; } clear(select(Child)); return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.item; } const choose = () => [Child]; clear(...choose()); return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.item; } const choose = () => Child; const snapshot = Child.item; clear(choose()); return snapshot;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.other; } const choose = () => Child; clear(choose()); return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.item; } clear(Object); return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.item; } const note = { item: 0 }; clear(note); return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } class Other {} function clear(target = Other) { delete target.other; } clear(Child); return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } delete Child.item; return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static get item() { return original; } } class Child extends Parent { static item = {}; } if (flag) delete Child.item; return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; static other = {}; } delete Child.other; return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } { class Child { static item = {}; } delete Child.item; } return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } const Alias = Child; delete Alias.item; return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } const Child = class extends Parent { static item = {}; }; delete Child["item"]; return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } delete Child[flag]; return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = { part: {} }; } delete Child.item.part; return Child.item;',
      expected: false,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; static { delete this.item; } } return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } Reflect.deleteProperty(Child, "item"); return Child.item;',
      expected: true,
    },
    {
      body: 'class Parent { static item = original; } class Child extends Parent { static item = {}; } if (false) delete Child.item; return Child.item;',
      expected: false,
    },
    {
      body: 'class Base { static item = original; } class Box extends Base { static read() {} } return Box.item;',
      expected: true,
    },
    {
      body: 'const Box = class {}; Box.item = original; return Box.item;',
      expected: true,
    },
    {
      body: 'class Box {} const Alias = Box; Alias.item = original; return Box.item;',
      expected: true,
    },
    {
      body: 'class Box { static item = original; } const Alias = Box; return Alias.item;',
      expected: true,
    },
    {
      body: 'class Box extends original {} return Box.item;',
      expected: true,
    },
    {
      body: 'class Box extends original { static item = {}; } return Box.item;',
      expected: false,
    },
    {
      body: 'class Box { static item = original; static get read() { return this.item; } } return Box.read;',
      expected: true,
    },
    {
      body: 'class Box { static item = {}; static get read() { return this.item; } } return Box.read;',
      expected: false,
    },
    {
      body: 'class Box { static item = original; } return Box.item;',
      expected: true,
    },
    {
      body: 'class Box { static item = original; } return Box;',
      expected: false,
    },
    {
      body: 'class Box { item = original; static item = {}; } return Box.item;',
      expected: false,
    },
    {
      body: 'class Box { static item = {}; } Box.item.value = original; return Box.item;',
      expected: false,
    },
    {
      body: 'class Box { static { this.item = original; } } return Box.item;',
      expected: true,
    },
    {
      body: 'const Box = class { static item = original; }; return Box.item;',
      expected: true,
    },
    {
      body: 'return (class { static { this.item = original; } }).item;',
      expected: true,
    },
    {
      body: 'class Base { static item = original; } class Box extends Base {} return Box.item;',
      expected: true,
    },
    {
      body: 'class Box { static self = this; static item = {}; } return Box.item;',
      expected: false,
    },
    {
      body: 'class Box { static get item() { return original; } } return Box.item;',
      expected: true,
    },
    {
      body: 'class Box { static get item() { return {}; } } return Box.item;',
      expected: false,
    },
    {
      body: 'class Box { static read() { return original; } } return Box.read;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { this.#initialize(); } #initialize() { this.item = original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Parent { constructor() { this.#initialize(); } #initialize() { this.item = {}; } } class Child extends Parent { #initialize() { this.item = original; } } return new Child().item;',
      expected: false,
    },
    {
      body: 'class Box { ready = (this.initialize(), true); initialize() { this.item = original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { initialize = () => { this.item = original; }; ready = (this.initialize(), true); } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { ready = (this.initialize(), true); initialize() { this.item = original; } initialize = () => {}; } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { initialize() { this.item = original; } initialize = () => {}; ready = (this.initialize(), true); } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { this.run(); } async run() { if (flag) { await 0; this.item = original; } } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { this.run(); } async run() { if (flag) { await 0; } this.item = original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { this.run(); } async run() { this.item = original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { this.run(); } async run() { await 0; this.item = original; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { this.run(); } async run() { if (flag) await 0; this.item = original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { this.run(); } *run() { this.item = original; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { this.run(); } *run(value = (this.item = original)) {} } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { this.initialize(); } initialize() { this.item = original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { const self = this; self.initialize(); } initialize() { this.item = original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { this.initialize(original); } initialize(value) { this.item = value; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { this.initialize({}); } initialize(value) { const saved = value; this.item = saved; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { this.initialize(); } initialize(value = original) { this.item = value; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { this.initialize(); } initialize() { this.item = original; } initialize = () => {}; } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { this.initialize(); } initialize() {} unused() { this.item = original; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { this.initialize(); } initialize() { this.store(); } store() { this.item = original; if (again) this.initialize(); } } return new Box().item;',
      expected: true,
    },
    { body: 'const { item = original } = {}; return item;', expected: true },
    { body: 'const [item = original] = []; return item;', expected: true },
    { body: 'const { item = original } = { item: {} }; return item;', expected: false },
    { body: 'const [item = original] = [false]; return item;', expected: false },
    { body: 'const { item = original } = loadOptions(); return item;', expected: true },
    {
      body: 'const { group: { item } = { item: original } } = {}; return item;',
      expected: true,
    },
    {
      body: 'const { group: { item } = { item: {}, ignored: original } } = {}; return item;',
      expected: false,
    },
    {
      body: 'const { group: { item = original } = { item: {} } } = {}; return item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { const [item = original] = []; this.item = item; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { const prefix = [original]; [, ...this.items] = [...prefix, {}]; } } return new Box().items;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { const prefix = [{}, original]; [, ...this.items] = [...prefix, {}]; } } return new Box().items;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { const prefix = [{ item: {} }]; prefix[0].item = original; [, ...this.items] = [...prefix, {}]; } } return new Box().items;',
      expected: true,
    },
    {
      body: 'class Box { constructor(value = (this.item = original)) {} } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor(value = (this.item = original)) {} } return new Box(123).item;',
      expected: false,
    },
    {
      body: 'class Box { constructor({ item = (this.item = original) } = {}) {} } return new Box({}).item;',
      expected: true,
    },
    {
      body: 'class Box { constructor({ item = (this.item = original) } = {}) {} } return new Box({ item: 123 }).item;',
      expected: false,
    },
    {
      body: 'function Box(value = (this.item = original)) {} return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { const self = this; class Nested { [(self.item = original, "label")]() {} } } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { const self = this; class Nested extends (self.item = original, Base) {} } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { const self = this; class Nested { run() { self.item = original; } last = (self.item = original); } } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { const self = this; self.item = original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { const self = this; (() => { self.item = original; })(); } } return new Box().item;',
      expected: true,
    },
    {
      body: 'const receiver = this; class Box { constructor() { receiver.item = original; this.item = {}; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { const source = { nested: { item: {} } }; source.nested.item = original; ({ ...this.data } = { ...source }); } } return new Box().data;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { const source = [{ item: {} }]; source[0].item = original; [, ...this.items] = [false, ...source]; } } return new Box().items;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { const source = { nested: {} }; ({ used: ignored, ...this.data } = { used: original, ...source }); } } return new Box().data;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { ({ used: ignored, ...this.data } = { ...{ used: original, retained: {} } }); } } return new Box().data;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { (({ item = (this.item = original) }) => {})({}); } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { (({ item = (this.item = original) }) => {})({ item: 123 }); } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { for ([this.item = original] of [[]]) {} } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { [, ...this.items] = [original, {}]; } } return new Box().items;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { ({ used: ignored, ...this.items } = { used: original, retained: {} }); } } return new Box().items;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { [, ...this.items] = [{}, original]; } } return new Box().items;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { ({ used: ignored, ...this.items } = { used: {}, retained: original }); } } return new Box().items;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { [this.item] = [original]; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { ({ label: this.item, unused: ignored } = { label: {}, unused: original }); } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { [this.item = original] = [{}]; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor(value = {}) { value.label = original; this.value = value; } } return new Box().value;',
      expected: true,
    },
    {
      body: 'class Box { constructor(value = { nested: {} }) { const alias = value; alias.nested.label = original; this.value = value; } } return new Box().value;',
      expected: true,
    },
    {
      body: 'class Box { constructor(value = {}) { value.label = original; this.value = {}; } } return new Box().value;',
      expected: false,
    },
    {
      body: 'function Base() { this.value = original; } class Derived extends Base {} return new Derived().value;',
      expected: true,
    },
    {
      body: 'const Base = function () { this.value = original; }; const Parent = Base as unknown as new () => { value: unknown }; class Derived extends Parent {} return new Derived().value;',
      expected: true,
    },
    {
      body: 'function Base(value = {}) { value.label = original; this.value = value; } class Derived extends Base { constructor() { super(); } } return new Derived().value;',
      expected: true,
    },
    {
      body: 'function Base() { this.value = {}; } class Derived extends Base {} return new Derived().value;',
      expected: false,
    },
    {
      body: 'function Base() { this.value = original; } class Derived extends Base { constructor() { return { value: {} }; } } return new Derived().value;',
      expected: false,
    },
    {
      body: 'class Box { constructor(item = original) { this.item = item; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor({ item = original } = {}) { this.item = item; } } return new Box({}).item;',
      expected: true,
    },
    {
      body: 'class Box { constructor(item = original) { this.item = item; } } return new Box({}).item;',
      expected: false,
    },
    {
      body: 'class Box { constructor({ item = original }) { this.item = item; } } return new Box({ item: {} }).item;',
      expected: false,
    },
    {
      body: 'class Box { constructor({ item } = { item: {}, unused: original }) { this.item = item; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor({ details: { item } = { item: {}, unused: original } }) { this.item = item; } } return new Box({}).item;',
      expected: false,
    },
    {
      body: 'class Box { constructor([item] = [{}, original]) { this.item = item; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor([head, ...items] = [original, {}]) { this.items = items; } } return new Box().items;',
      expected: false,
    },
    {
      body: 'class Box { constructor([head, ...items] = [{}, original]) { this.items = items; } } return new Box().items;',
      expected: true,
    },
    {
      body: 'class Box { constructor({ values: [head, ...items] } = { values: [original, {}] }) { this.items = items; } } return new Box().items;',
      expected: false,
    },
    {
      body: 'class Box { constructor([first, second, ...items] = [{}, original]) { this.items = items; } } return new Box().items;',
      expected: false,
    },
    {
      body: 'const more = loadOptions(); class Box { constructor([head, ...items] = [...more, original]) { this.items = items; } } return new Box().items;',
      expected: true,
    },
    {
      body: 'const source = [{}, {}]; source[1] = original; class Box { constructor([head, ...items] = source) { this.items = items; } } return new Box().items;',
      expected: true,
    },
    {
      body: 'class Box { constructor([first, ...[item]] = [{}, original]) { this.item = item; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor({ items: [first, second, ...[item]] = [{}, {}, original] } = {}) { this.item = item; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor([first, ...[item]] = [{}, {}]) { this.item = item; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor({ rows: [first, ...items] } = { rows: [{}, {}], unused: original }) { this.items = items; } } return new Box().items;',
      expected: false,
    },
    {
      body: 'class Box { constructor([first, ...[{ item } = { item: {}, unused: original }]] = [{}]) { this.item = item; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { constructor([first, ...[item]] = [{}, ...[original]]) { this.item = item; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor({ first, second } = { first: original, second: {} }) { this.first = first; this.second = second; } } return new Box().first;',
      expected: true,
    },
    {
      body: 'class Box { constructor({ tap, item } = { get tap() { return (this.item = original, original); }, item: {} }) { this.item = item; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'const options: { item?: object } = { item: {} }; delete options.item; class Box { constructor({ item = original }: { item?: object }) { this.item = item; } } return new Box(options).item;',
      expected: true,
    },
    {
      body: 'const options = { item: {} }; options.item = undefined; class Box { constructor({ item = original }) { this.item = item; } } return new Box(options).item;',
      expected: true,
    },
    {
      body: 'const options = { item: {} }; const alias = options; delete alias.item; class Box { constructor({ item = original }) { this.item = item; } } return new Box(options).item;',
      expected: true,
    },
    {
      body: 'const options = { item: {} }; class Box { constructor({ item = original }, extra) { this.item = item; } } return new Box(options, (delete options.item, 0)).item;',
      expected: true,
    },
    {
      body: 'class Box { constructor({ options: { item = original } }) { this.item = item; } } return new Box({ options: { item: {} } }).item;',
      expected: false,
    },
    {
      body: 'const options = { item: {} }; delete options.item; class Box { constructor({ item = original }) { this.item = {}; } } return new Box(options).item;',
      expected: false,
    },
    {
      body: 'class Box { constructor(item = original) { this.item = item; } } return flag ? new Box().item : new Box({}).item;',
      expected: true,
    },
    {
      body: 'class Parent { constructor(item) { this.item = item; } } class Child extends Parent { constructor() { super(original); } } return new Child().item;',
      expected: true,
    },
    {
      body: 'class Parent { constructor(item) { this.item = item; } } class Child extends Parent { constructor() { super({}); } } return new Child().item;',
      expected: false,
    },
    {
      body: 'class Parent { constructor(item = original) { this.item = item; } } class Child extends Parent { constructor() { super({}); } } return new Child().item;',
      expected: false,
    },
    {
      body: 'class Parent { constructor(item = original) { this.item = item; } } class Child extends Parent {} return new Child().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor({ item = original }) { this.item = item; } } return new Box(...[{ item: {} }]).item;',
      expected: false,
    },
    {
      body: 'class Box { constructor(item = original) { this.item = item; } } class Holder { child = new Box(); } return flag ? new Box({}).item : new Holder().child;',
      expected: true,
    },
    {
      body: 'class Parent { constructor(item) { this.item = item; } } class Child extends Parent { constructor(item = original) { super(item); } } return new Child().item;',
      expected: true,
    },
    {
      body: 'class Parent { constructor(item) { this.item = item; } } class Child extends Parent { constructor(item) { item = original; super(item); } } return new Child({}).item;',
      expected: true,
    },
    {
      body: 'function make(seed) { class Parent { constructor(item) { this.item = item; } } class Child extends Parent { constructor() { super(seed); } } return new Child(); } return make({}).item;',
      expected: false,
    },
    {
      body: 'function make(seed) { class Box { item = seed; } return new Box(); } return make({}).item;',
      expected: false,
    },
    {
      body: 'function make(seed) { class Box { constructor() { this.item = seed; } } return new Box(); } return make({}).item;',
      expected: false,
    },
    {
      body: 'function make(seed) { class Leaf { item = seed; } class Box { child = new Leaf(); } return new Box(); } return make({}).child.item;',
      expected: false,
    },
    {
      body: 'function make(seed) { class Box { item = seed; } return new Box(); } return make(original).item;',
      expected: true,
    },
    {
      body: 'function make(seed) { class Box { item = seed; } return new Box(); } return flag ? make(original).item : make({}).item;',
      expected: true,
    },
    {
      body: 'function make(seed) { class Box { item = seed; } return new Box(); } return flag ? make(original).item : make(original);',
      expected: true,
    },
    {
      body: 'function make() { class Box { item = original; } return new Box(); } return make().item;',
      expected: true,
    },
    {
      body: 'class Box { item = original; } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { items = []; constructor() { this.items.push(original); } } return new Box().items[0];',
      expected: true,
    },
    {
      body: 'class Box { items = []; constructor() { this.items.push(original); } } return new Box();',
      expected: false,
    },
    {
      body: 'class Box { item = {}; constructor() { this.set(original); } set(value) { return value; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { items = []; constructor() { const items = this.items; items.push(original); } } return new Box().items;',
      expected: true,
    },
    {
      body: 'const items = this.items; class Box { items = []; constructor() { items.push(original); } } return new Box().items;',
      expected: false,
    },
    {
      body: 'class Box { item = {}; constructor() { this.set(original); } set(value) { return value; } read() { return this.item; } } const item = new Box().item; return item;',
      expected: false,
    },
    {
      body: 'class Box { item = {}; constructor() { this.set(original); } set(value) { this.item = value; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { item = {}; constructor() { this.set(original); } set(value) { return value; } } class Derived extends Box { set(value) { this.item = value; } } return new Derived().item;',
      expected: true,
    },
    {
      body: 'class Box { item = {}; constructor() { this.set(original); } set(value) { return value; } } Box.prototype.set = function (value) { this.item = value; }; return new Box().item;',
      expected: true,
    },
    {
      body: 'class Items extends Array { constructor() { super(); Array.prototype.push.call(this, original); } push(value) { return 0; } } return new Items()[0];',
      expected: true,
    },
    {
      body: 'class Items extends Array { constructor() { super(); this.push(original); } } return new Items()[0];',
      expected: true,
    },
    {
      body: 'class Items extends Array { constructor() { super(); const list = this; list.push(original); } } return new Items()[0];',
      expected: true,
    },
    {
      body: 'class Items extends Array { constructor() { super(); this.push(original); } } return new Items();',
      expected: false,
    },
    {
      body: 'class Box { constructor() { this.item = original; } } return new Box().item;',
      expected: true,
    },
    {
      body: 'function Box() { this.item = original; } return new Box().item;',
      expected: true,
    },
    {
      body: 'class Parent { item = original; } class Box extends Parent {} return new Box().item;',
      expected: true,
    },
    {
      body: 'class Box { local = {}; item = this.local; } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { static source = original; item = {}; } return new Box().item;',
      expected: false,
    },
    {
      body: 'class Box { item = original; } return new Box();',
      expected: false,
    },
    {
      body: 'class Box { item = original; constructor() { return { item: {} }; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'const box = { nested: {} }; box.nested.item = original; return box.nested.item;',
      expected: true,
    },
    {
      body: 'const box = { nested: {} }; box["nested"].item = original; return box.nested;',
      expected: true,
    },
    {
      body: 'const box = { nested: {} }; box.nested.item = original; return box;',
      expected: false,
    },
    {
      body: 'const box = { nested: {} }; box.nested.item = { label: "local" }; return box.nested.item;',
      expected: false,
    },
    {
      body: 'function Box() { return original; } return new Box().label;',
      expected: true,
    },
    {
      body: 'class Box { constructor() { return { label: original }; } } return new Box().label;',
      expected: true,
    },
    {
      body: 'function Box(value) { this.label = value; } return new Box(original).label;',
      expected: true,
    },
    {
      body: 'function Box(value) { this.label = value; } const Bound = Box.bind(null, original); return new Bound().label;',
      expected: true,
    },
    {
      body: 'function Box(value) { this.label = value; } const Bound = Box.bind(original, {}); return new Bound().label;',
      expected: false,
    },
    {
      body: 'class Box { constructor() { return { label: { text: "local" } }; } } return new Box().label;',
      expected: false,
    },
    {
      body: 'function Box() { return original; } const box = new Box(); return flag ? box : box.label;',
      expected: true,
    },
    {
      body: 'function Box() { return original; } const box = new Box(); return flag ? box.label : box;',
      expected: true,
    },
    {
      body: 'function Box() { return { label: "local" }; } const box = new Box(); return flag ? box : box.label;',
      expected: false,
    },
    {
      body: 'function handler() {} handler.item = original; return handler.item;',
      expected: true,
    },
    {
      body: 'function handler() {} const alias = handler; alias.item = original; return handler.item;',
      expected: true,
    },
    {
      body: 'function handler() {} handler.item = original; return handler;',
      expected: false,
    },
    {
      body: 'function handler() {} function setup() { function handler() {} handler.item = original; } setup(); return handler.item;',
      expected: false,
    },
    {
      body: 'function relay(value) { value = original; return value; } return relay({});',
      expected: true,
    },
    {
      body: 'function relay(value = original) { return value; } return relay();',
      expected: true,
    },
    {
      body: 'function relay(value = original) { return value; } return flag ? relay() : relay({});',
      expected: true,
    },
    {
      body: 'function relay(value = original) { return value; } return relay({});',
      expected: false,
    },
    {
      body: 'function relay({ item = original }) { return item; } return relay({});',
      expected: true,
    },
    {
      body: 'function relay({ item = original }) { return item; } return relay({ item: {} });',
      expected: false,
    },
    {
      body: 'function relay(value = { item: original }) { return value; } return relay();',
      expected: false,
    },
    {
      body: 'function relay(value = { item: original }) { return value; } return relay().item;',
      expected: true,
    },
    {
      body: 'function relay({ item } = { item: {}, unused: original }) { return item; } return relay();',
      expected: false,
    },
    {
      body: 'function relay({ fixed, ...rest } = { fixed: original, item: {} }) { return rest; } return relay().item;',
      expected: false,
    },
    {
      body: 'function relay({ fixed, ...rest } = { fixed: {}, item: original }) { return rest; } return relay().item;',
      expected: true,
    },
    {
      body: 'function relay({ group: { ["fixed"]: ignored, ...rest } } = { group: { fixed: original, rest: {} } }) { return rest; } return relay().rest;',
      expected: false,
    },
    {
      body: 'function relay({ 0: ignored, ...rest } = { 0: original, rest: {} }) { return rest; } return relay().rest;',
      expected: false,
    },
    {
      body: 'function relay({ fixed, ...rest } = { fixed: {}, rest: original }) { return rest; } return relay().rest;',
      expected: true,
    },
    {
      body: 'function relay({ fixed, ...rest } = { ...original }) { return rest; } return relay().item;',
      expected: true,
    },
    {
      body: 'class Box { constructor({ fixed, ...rest } = { fixed: original, item: {} }) { this.item = rest; } } return new Box().item;',
      expected: false,
    },
    {
      body: 'function relay(value = original, again) { return again ? relay() : value; } return relay({}, true);',
      expected: true,
    },
    {
      body: 'function relay(value) { [...value] = original; return value; } return relay([]);',
      expected: false,
    },
    {
      body: 'function relay(value) { [...value] = original; return value; } return relay([])[0];',
      expected: true,
    },
    {
      body: 'function relay(value) { ({ fixed, ...value } = original); return value; } return relay({});',
      expected: false,
    },
    {
      body: 'function relay(value) { ({ fixed, ...value } = original); return value.item; } return relay({});',
      expected: true,
    },
    {
      body: 'function relay(value) { [...[value]] = original; return value; } return relay([]);',
      expected: true,
    },
    {
      body: 'function relay(value) { ({ items: [...value] } = original); return value; } return relay([]);',
      expected: false,
    },
    {
      body: 'let value; [...value] = original; return value;',
      expected: false,
    },
    {
      body: 'let value; [...value] = original; return value[0];',
      expected: true,
    },
    {
      body: 'function relay(value) { value = { item: original }; return value; } return relay({}).item;',
      expected: true,
    },
    {
      body: 'function relay(value) { value = { item: original }; return value; } return relay({});',
      expected: false,
    },
    {
      body: 'function relay(value) { const alias = value; alias.item = original; return value.item; } return relay({});',
      expected: true,
    },
    {
      body: 'function relay(value) { value.item = original; return value; } return relay({});',
      expected: false,
    },
    {
      body: 'function relay(value, other) { other.item = original; return value.item; } return relay({ item: {} }, {});',
      expected: false,
    },
    {
      body: 'function relay(value) { return value; } return relay(original);',
      expected: true,
    },
    {
      body: 'class Box { item = original; } return Reflect.construct(Box, []).item;',
      expected: true,
    },
    {
      body: 'class Box { item = original; } const Bound = Box.bind(null); return Reflect.construct(Bound, []).item;',
      expected: true,
    },
    {
      body: 'class Box { item = original; } const Bound = Box.bind(null); return new Bound().item;',
      expected: true,
    },
    {
      body: 'function Box(item) { this.item = item; } const Bound = Box.bind(null, original); return Reflect.construct(Bound, []).item;',
      expected: true,
    },
    {
      body: 'function Box(first, item = original) { this.item = item; } const Bound = Box.bind(null, {}); return Reflect.construct(Bound, [{}]).item;',
      expected: false,
    },
    {
      body: 'function Box(first, item = original) { this.item = item; } const Bound = Box.bind(null, {}); const provided = [{}]; provided.length = 0; return Reflect.construct(Bound, provided).item;',
      expected: true,
    },
    {
      body: 'function Box(item = original) { this.item = item; } const Bound = Box.bind(null, {}); return Reflect.construct(Bound, []).item;',
      expected: false,
    },
    {
      body: 'const extras = loadOptions(); function Box(item = original) { this.item = item; } return Reflect.construct(Box.bind(null, {}, ...extras), []).item;',
      expected: false,
    },
    {
      body: 'const extras = loadOptions(); function Box(item = original) { this.item = item; } return Reflect.construct(Box.bind(...[null, {}], ...extras), []).item;',
      expected: false,
    },
    {
      body: 'const extras = loadOptions(); function Box(item = original) { this.item = item; } const Bound = Box.bind(null, {}, ...extras); return new Bound().item;',
      expected: false,
    },
    {
      body: 'const extras = loadOptions(); function Box(first, item = original) { this.item = item; } return Reflect.construct(Box.bind(null, {}, ...extras), []).item;',
      expected: true,
    },
    {
      body: 'const extras = loadOptions(); function Box(item = original) { this.item = item; } return Reflect.construct(Box.bind(...extras, {}), []).item;',
      expected: true,
    },
    {
      body: 'function Box(item = {}) { this.item = item; } const Bound = Box.bind(original); return Reflect.construct(Bound, []).item;',
      expected: false,
    },
    {
      body: 'class Fresh { item = {}; } class Box { item = original; static bind() { return Fresh; } } const Bound = Box.bind(null); return Reflect.construct(Bound, []).item;',
      expected: false,
    },
    {
      body: 'class Box { item = original; } class Alternate { item = {}; } return Reflect.construct(Box, [], Alternate).item;',
      expected: true,
    },
    {
      body: 'class Box { item = {}; } class Alternate { item = original; } return Reflect.construct(Box, [], Alternate).item;',
      expected: false,
    },
    {
      body: 'class Box { constructor(item = original) { this.item = item; } } return Reflect.construct(Box, []).item;',
      expected: true,
    },
    {
      body: 'class Box { constructor(item = original) { this.item = item; } } return Reflect.construct(Box, [{}]).item;',
      expected: false,
    },
    {
      body: 'const args = [{}]; const removeArgument = () => { args.length = 0; return Box; }; class Box { constructor(item = original) { this.item = item; } } return Reflect.construct(Box, args, removeArgument()).item;',
      expected: true,
    },
    {
      body: 'function Box() { return original; } return Reflect.construct(Box, []).item;',
      expected: true,
    },
    {
      body: 'return Reflect.construct(UnknownConstructor, [original]).item;',
      expected: true,
    },
    {
      body: 'class Box { item = original; } const Reflect = { construct() { return { item: {} }; } }; return Reflect.construct(Box, []).item;',
      expected: false,
    },
    {
      body: 'function choose(value, again) { return again ? choose(original, false) : {}; } return choose({}, true);',
      expected: false,
    },
    {
      body: 'function choose(value, again) { return again ? choose(original, false) : flag ? { item: {} } : { item: [] }; } return choose({}, true).item;',
      expected: false,
    },
    {
      body: 'function choose(value, again) { return again ? choose(original, false) : { value }; } return choose({}, true);',
      expected: false,
    },
    {
      body: 'function choose(value, again) { return again ? choose(original, false) : { value }; } return choose({}, true).value;',
      expected: true,
    },
    {
      body: 'function choose(value, again) { return again ? choose(original, false) : other(); } return choose({}, true);',
      expected: true,
    },
    {
      body: 'function choose(value, again) { notify(); return again ? choose(original, false) : {}; } return choose({}, true);',
      expected: true,
    },
    {
      body: 'function choose(value, again) { return again ? other() : {}; } function other() { return choose(original, false); } return choose({}, true);',
      expected: true,
    },
    {
      body: 'function choose(value, again) { return again ? choose(original, false) : value; } return choose({ label: "local" }, true);',
      expected: true,
    },
    {
      body: 'function choose(value, again) { return again ? choose(value, false) : value; } return choose({ label: "local" }, true);',
      expected: false,
    },
  ])('traces the formal in $body', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'origin.ts',
      `export function outer(original, flag) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });

  it('visits shared field constructors once per origin proof', () => {
    const depth = 10;
    const declarations = Array.from({ length: depth }, (_, index) => {
      if (index === 0) return 'class Layer0 { left = {}; }';
      const previous = `Layer${index - 1}`;
      return `class Layer${index} { left = new ${previous}(); right = new ${previous}(); }`;
    });
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'layers.ts',
      `export function outer() { ${declarations.join(' ')} return new Layer${depth - 1}().left; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);
    const seenClasses = vi.fn(CALLEES.classesOf);

    expect(formalBehind(answer, false, { ...CALLEES, classesOf: seenClasses })).toBe(false);
    expect(seenClasses.mock.calls.length).toBeLessThanOrEqual(depth * 2 * 2);
  });

  it.each([
    { leaf: '{}', expected: false },
    { leaf: 'original', expected: true },
  ])(
    'reads a shared factory answer once across branches containing $leaf',
    ({ leaf, expected }) => {
      const depth = 7;
      const factories = Array.from({ length: depth }, (_, index) => {
        if (index === 0)
          return `function make0() { class Leaf { child = ${leaf}; } return new Leaf(); }`;
        const previous = `make${index - 1}`;
        return `function make${index}(compact) {
        class Branch { child = compact ? ${previous}(true) : ${previous}(false); }
        return new Branch();
      }`;
      });
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'factories.ts',
        `export function outer(original) { ${factories.join(' ')} return make${depth - 1}(true).child; }`,
      );
      const [fn] = parsed.sourceFile.statements;
      assert(fn !== undefined && isFunctionDeclaration(fn));
      const [answer] = answersOf(fn);
      assert(answer !== undefined);
      const seenClasses = vi.fn(CALLEES.classesOf);

      expect(formalBehind(answer, false, { ...CALLEES, classesOf: seenClasses })).toBe(expected);
      expect(seenClasses.mock.calls.length).toBeLessThanOrEqual(depth * 2);
    },
  );

  it('does not reuse an answer that relied on a recursive fallback', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'recursive-calls.ts',
      `export function outer(original, flag) {
        function choose(value, again) { return again ? choose(value, false) : value; }
        return flag ? choose(original, true) : choose({}, true);
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);
    const seenFunctions = vi.fn(CALLEES.functionsOf);
    const visitsPerBranch = 2;

    expect(formalBehind(answer, false, { ...CALLEES, functionsOf: seenFunctions })).toBe(true);
    expect(seenFunctions).toHaveBeenCalledTimes(visitsPerBranch * 2);
  });
});

describe('the effective object getter paired with a setter', () => {
  it.each([
    { fields: 'get [key]() { return function label() {}; }, set run(value) {}', unread: true },
    { fields: 'get run() { return function label() {}; }, set run(value) {}', unread: true },
    {
      fields: 'get [key]() { return function label() {}; }, ...{ run: 0 }, set run(value) {}',
      unread: false,
    },
    { fields: '[key]: 0, set run(value) {}', unread: false },
    { fields: '...source, set run(value) {}', unread: false },
    { fields: 'get [key]() {}, run: makeRun(), set run(value) {}', unread: false },
    { fields: 'set run(value) {}', unread: false },
  ])('reads setter uncertainty in $fields', ({ fields, unread }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'accessor.ts', `const object = { ${fields} };`);
    const [statement] = parsed.sourceFile.statements;
    assert(statement !== undefined && isVariableStatement(statement));
    const value = statement.declarationList.declarations[0]?.initializer;
    assert(value !== undefined && isObjectLiteralExpression(value));

    const methods = objectMethods(value);

    expect(methods.get('run')).toStrictEqual([]);
    expect(unknownMethod(methods, 'run')).toBe(unread);
  });
});

describe('object methods copied through constant aliases', () => {
  it('indexes lexical uses once as the alias chain grows', () => {
    using api = openTypeScript();
    const traversals = (length: number) => {
      const aliases = Array.from({ length }, (_, index) => `const a${index + 1} = a${index};`);
      using parsed = parseModule(
        api,
        'aliases.ts',
        ['const a0 = { run() {} };', ...aliases, `const result = { ...a${length} };`].join('\n'),
      );
      const last = parsed.sourceFile.statements.at(-1);
      assert(last !== undefined && isVariableStatement(last));
      const result = last.declarationList.declarations[0]?.initializer;
      assert(result !== undefined && isObjectLiteralExpression(result));
      const visits = vi.spyOn(parsed.sourceFile, 'forEachChild');

      expect(objectMethods(result).has('run')).toBe(true);

      return visits.mock.calls.length;
    };

    expect(traversals(32)).toBeLessThanOrEqual(traversals(4) + 1);
  });

  it.each([
    { use: 'inspect(sibling);', opaque: true },
    { use: 'function local(sibling) { inspect(sibling); }', opaque: false },
  ])('follows lexical alias exposure in $use', ({ use, opaque }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'alias-use.ts',
      `
      const source = { run() {} };
      const sibling = source;
      const copy = source;
      ${use}
      const result = { ...copy };
    `,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isVariableStatement(last));
    const result = last.declarationList.declarations[0]?.initializer;
    assert(result !== undefined && isObjectLiteralExpression(result));

    expect(unknownMethod(objectMethods(result), 'run')).toBe(opaque);
  });
});

describe('callable alternatives of object entries', () => {
  it.each([
    {
      fields: 'run: flag ? function () {} : makeRun()',
      available: 1,
      unread: true,
    },
    {
      fields: 'run: flag ? function () {} : externalFactory()',
      available: 1,
      unread: true,
    },
    {
      fields: 'run: flag ? function () {} : input',
      available: 1,
      unread: true,
    },
    {
      fields: '...{ run: flag ? function () {} : makeRun() }, label() {}',
      available: 1,
      unread: true,
    },
    {
      fields: '__proto__: { run: flag ? function () {} : makeRun() }, label() {}',
      available: 1,
      unread: true,
    },
    {
      fields: '__proto__: { run: makeRun() }, run() {}',
      available: 1,
      unread: false,
    },
    {
      fields: '...{ run: makeRun() }, run: flag ? function () {} : 0',
      available: 1,
      unread: false,
    },
    { fields: 'run: 0', available: 0, unread: false },
    { fields: 'run', available: 0, unread: false },
    { fields: 'get run() { return makeRun(); }', available: 0, unread: true },
  ])('keeps named uncertainty for $fields', ({ fields, available, unread }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'method-source.ts',
      `function makeRun() { return function () { this.changed = true; }; }
      const run = 0;
      const receiver = { ${fields} };`,
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isVariableStatement(statement));
    const object = statement.declarationList.declarations[0]?.initializer;
    assert(object !== undefined && isObjectLiteralExpression(object));

    const methods = objectMethods(object);

    expect(methods.get('run')).toHaveLength(available);
    expect(unknownMethod(methods, 'run')).toBe(unread);
    expect(unknownMethod(methods, 'other')).toBe(false);
  });
});

describe('origins returned by a template tag', () => {
  it.each([
    {
      body: 'function tag(_strings, value = original) { return value; } return tag`draft`;',
      expected: true,
    },
    {
      body: `function tag(_strings, value = original) { return value; } return tag\`draft\${0}\`;`,
      expected: false,
    },
    {
      body: `function tag(_strings, value = original) { return value; } return tag\`draft\${undefined}\`;`,
      expected: true,
    },
    {
      body: 'function tag(strings = original) { return strings; } return tag`draft`;',
      expected: false,
    },
    {
      body: 'function tag([first = original]) { return first; } return tag`draft`;',
      expected: false,
    },
    {
      body: 'function tag([, second = original]) { return second; } return tag`draft`;',
      expected: true,
    },
    {
      body: 'function tag(_strings, ...[first = original]) { return first; } return tag`draft`;',
      expected: true,
    },
    {
      body: `function identity(_strings, value) { return value; } return identity\`\${original}\`;`,
      expected: true,
    },
    { body: 'function captured() { return original; } return captured`draft`;', expected: true },
    { body: `function local() { return {}; } return local\`\${original}\`;`, expected: false },
    { body: `return fallback\`\${original}\`;`, expected: true },
    { body: 'return original.read`draft`;', expected: true },
    { body: `return String.raw\`\${original}\`;`, expected: false },
    {
      body: `function holder(_strings, value) { return { item: value }; } return holder\`\${original}\`.item;`,
      expected: true,
    },
  ])('traces $body', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'tag.ts',
      `export function outer(original, fallback) { ${body} }`,
    );
    const [outer] = parsed.sourceFile.statements;
    assert(outer !== undefined && isFunctionDeclaration(outer));
    const [answer] = answersOf(outer);
    assert(answer !== undefined);
    const callees: Callees = {
      ...CALLEES,
      functionsOf(callee, keys) {
        const functions = functionNodes(callee, keys);
        return { functions, unread: functions.length === 0 };
      },
      nativePathOf: (callee) => (callee.getText() === 'String.raw' ? 'String.raw' : undefined),
    };

    expect(formalBehind(answer, false, callees)).toBe(expected);
  });
});

describe('captured collections detached from their instance fields', () => {
  it.each([
    {
      body: 'class Box { items = []; constructor() { const old = this.items; this.items = []; old.push(original); } } return new Box().items;',
      expected: false,
    },
    {
      body: 'class Box { group = { items: [] }; constructor() { const old = this.group.items; this.group = { items: [] }; old.push(original); } } return new Box().group.items;',
      expected: false,
    },
    {
      body: 'class Box { items = []; constructor() { const old = this.items; this.items = []; const captured = old; captured.push(original); } } return new Box().items;',
      expected: false,
    },
    {
      body: 'class Box { items = []; constructor() { const old = this.items; if (flag) this.items = []; old.push(original); } } return new Box().items;',
      expected: true,
    },
    {
      body: 'class Box { items = []; constructor() { this.items = []; const current = this.items; current.push(original); } } return new Box().items;',
      expected: true,
    },
    {
      body: 'class Box { group = { items: [] }; constructor() { const group = this.group; this.group.items = []; group.items.push(original); } } return new Box().group.items;',
      expected: true,
    },
    {
      body: 'class Box { items = []; kept = []; constructor() { const old = this.items; this.kept = old; this.items = []; old.push(original); } } return new Box().kept;',
      expected: true,
    },
    {
      body: 'class Box { items = []; constructor() { const old = this.items; const saved = this.items; this.items = []; old.push(original); this.items = saved; } } return new Box().items;',
      expected: true,
    },
  ])('checks the origin through $body', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'instance-aliases.ts',
      `function read(original: string, flag: boolean) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('constructor-installed values from inherited helpers', () => {
  it.each([
    {
      what: 'a source base prototype method',
      body: `class Parent { initialize() { this.item = original; } }
             class Child extends Parent { constructor() { super(); this.initialize(); } }`,
      expected: true,
    },
    {
      what: 'an override visible while a base constructor runs',
      body: `class Top { initialize() { this.item = original; } }
             class Parent extends Top { constructor() { super(); this.initialize(); } }
             class Child extends Parent { initialize() {} }`,
      expected: false,
    },
    {
      what: 'a derived override that supplies a base constructor write',
      body: `class Parent { constructor() { this.initialize(); } initialize() {} }
             class Child extends Parent { initialize() { this.item = original; } }`,
      expected: true,
    },
    {
      what: 'a derived field unavailable while the base constructor runs',
      body: `class Parent { constructor() { this.initialize(); } initialize() {} }
             class Child extends Parent { initialize = () => { this.item = original; }; }`,
      expected: false,
    },
    {
      what: 'a base prototype still available before a quiet derived field is installed',
      body: `class Parent { constructor() { this.initialize(); } initialize() { this.item = original; } }
             class Child extends Parent { initialize = () => {}; }`,
      expected: true,
    },
    {
      what: 'a base field shadowing a derived prototype while a base constructor runs',
      body: `class Top { initialize = () => { this.item = original; }; }
             class Parent extends Top { constructor() { super(); this.initialize(); } }
             class Child extends Parent { initialize() {} }`,
      expected: true,
    },
    {
      what: 'a derived override visible before a base field initializer completes',
      body: `class Parent { ready = (this.initialize(), true); initialize() {} }
             class Child extends Parent { initialize() { this.item = original; } }`,
      expected: true,
    },
    {
      what: 'a dispatch result independently cached for differing constructed receivers',
      body: `class Parent { constructor() { this.initialize(); } initialize() {} }
             class Quiet extends Parent {}
             class Active extends Parent { initialize() { this.item = original; } }
             class Child { item = flag ? new Active().item : new Quiet().item; }`,
      expected: true,
    },
    {
      what: 'a constructor default selected only for the receiver that actually uses it',
      body: `class Parent { constructor(value = (this.initialize(), {})) {} initialize() {} }
             class Active extends Parent { initialize() { this.item = original; } }
             class Quiet extends Parent {}
             class Child { item = flag ? new Active({}).item : new Quiet().item; }`,
      expected: false,
    },
    {
      what: 'a later argument site admitting a default write for the same receiver',
      body: `class Parent { constructor(value = (this.initialize(), {})) {} initialize() {} }
             class Active extends Parent { initialize() { this.item = original; } }
             class Child { item = flag ? new Active().item : new Active({}).item; }`,
      expected: true,
    },
    {
      what: 'a derived prototype override',
      body: `class Parent { initialize() { this.item = original; } }
             class Child extends Parent {
               constructor() { super(); this.initialize(); }
               initialize() {}
             }`,
      expected: false,
    },
    {
      what: 'a base callable field shadowing a derived prototype method',
      body: `class Parent { initialize = () => { this.item = original; }; }
             class Child extends Parent {
               constructor() { super(); this.initialize(); }
               initialize() {}
             }`,
      expected: true,
    },
    {
      what: 'a quiet base field shadowing a derived prototype method',
      body: `class Parent { initialize = () => {}; }
             class Child extends Parent {
               constructor() { super(); this.initialize(); }
               initialize() { this.item = original; }
             }`,
      expected: false,
    },
    {
      what: 'a derived field shadowing an inherited implementation',
      body: `class Parent { initialize() { this.item = original; } }
             class Child extends Parent {
               initialize = () => {};
               constructor() { super(); this.initialize(); }
             }`,
      expected: false,
    },
    {
      what: 'an inherited helper calling back into the actual receiver',
      body: `class Parent { initialize() { this.store(); } store() {} }
             class Child extends Parent {
               constructor() { super(); this.initialize(); }
               store() { this.item = original; }
             }`,
      expected: true,
    },
    {
      what: 'multiple source heritage alternatives',
      body: `class First { initialize() { this.item = original; } }
             class Second { initialize() {} }
             const Parent = flag ? First : Second;
             class Child extends Parent { constructor() { super(); this.initialize(); } }`,
      expected: true,
    },
    {
      what: 'a known source alternative beside an opaque base',
      body: `class Known { initialize() { this.item = original; } }
             const Parent = flag ? Known : loadParent();
             class Child extends Parent { constructor() { super(); this.initialize(); } }`,
      expected: true,
    },
    {
      what: 'a write shadowed only along its own heritage alternative',
      body: `class First { initialize() { this.item = original; } }
             class Shadowed extends First { initialize = () => {}; }
             class Other { initialize() {} }
             const Parent = flag ? Shadowed : Other;
             class Child extends Parent { constructor() { super(); this.initialize(); } }`,
      expected: false,
    },
    {
      what: 'an opaque field shadowing a source base implementation',
      body: `class Parent { initialize() { this.item = original; } }
             class Child extends Parent {
               initialize = loadInitializer();
               constructor() { super(); this.initialize(); }
             }`,
      expected: false,
    },
    {
      what: 'an inherited field available before a later derived field initializes',
      body: `class Parent { initialize = () => { this.item = original; }; }
             class Child extends Parent {
               ready = (this.initialize(), true);
               initialize = () => {};
             }`,
      expected: true,
    },
  ])('traces $what', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'inherited-helpers.ts',
      `function read(original: unknown, flag: boolean) { ${body} return new Child().item; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('getter answers on the receiver actually read', () => {
  it.each([
    {
      what: 'another instance getter returning a captured input',
      program:
        'class Box { get item() { return this.value; } get value() { return original; } } return new Box().item;',
      expected: true,
    },
    {
      what: 'a computed getter on a constant alias of this',
      program:
        'class Box { get item() { const box = this; return box["value"]; } get value() { return original; } } return new Box().item;',
      expected: true,
    },
    {
      what: 'an inherited getter calling a lexical arrow on the derived instance',
      program:
        'class Base { get item() { const read = () => this.value; return read(); } get value() { return {}; } } class Box extends Base { get value() { return original; } } return new Box().item;',
      expected: true,
    },
    {
      what: 'a fresh overriding instance getter',
      program:
        'class Base { get item() { return this.value; } get value() { return original; } } class Box extends Base { get value() { return {}; } } return new Box().item;',
      expected: false,
    },
    {
      what: 'a lexical arrow reading a fresh override',
      program:
        'class Base { get item() { const pick = () => this.value; return pick(); } get value() { return original; } } class Box extends Base { get value() { return {}; } } return new Box().item;',
      expected: false,
    },
    {
      what: 'the inherited field snapshot at the original getter read',
      program:
        'class Base { get item() { return this.value; } get value() { return original; } } class Box extends Base { value = {}; } const box = new Box(); const snapshot = box.item; delete box.value; return snapshot;',
      expected: false,
    },
    {
      what: 'an inherited getter exposed before reading the delegating getter',
      program:
        'class Base { get item() { return this.value; } get value() { return original; } } class Box extends Base { value = {}; } const box = new Box(); delete box.value; return box.item;',
      expected: true,
    },
    {
      what: 'the prototype supplied to a reflected construction',
      program:
        'class Box {} class View { get item() { return this.value; } get value() { return original; } } return Reflect.construct(Box, [], View).item;',
      expected: true,
    },
    {
      what: 'a fresh value reached through three accessors',
      program:
        'class Box { get item() { return this.next; } get next() { return this.value; } get value() { return {}; } } return new Box().item;',
      expected: false,
    },
    {
      what: 'a recursive getter with a branch returning the captured input',
      program:
        'class Box { get item() { return flag ? this.next : original; } get next() { return this.item; } } return new Box().item;',
      expected: true,
    },
    {
      what: 'a superclass getter returning a captured input',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { get item() { return super.item; } } return new Box().item;',
      expected: true,
    },
    {
      what: 'a superclass getter using the derived instance receiver',
      program:
        'class Parent { get item() { return this.value; } get value() { return {}; } } class Box extends Parent { get item() { return super.item; } get value() { return original; } } return new Box().item;',
      expected: true,
    },
    {
      what: 'a superclass getter using a fresh override',
      program:
        'class Parent { get item() { return this.value; } get value() { return original; } } class Box extends Parent { get item() { return super.item; } get value() { return {}; } } return new Box().item;',
      expected: false,
    },
    {
      what: 'a superclass getter despite an instance field of that name',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; get result() { return super.item; } } return new Box().result;',
      expected: true,
    },
    {
      what: 'a superclass method hiding a farther getter',
      program:
        'class Grand { get item() { return original; } } class Parent extends Grand { item() {} } class Box extends Parent { get result() { return super.item; } } return new Box().result;',
      expected: false,
    },
    {
      what: 'a superclass auto-accessor hiding a farther getter',
      program:
        'class Grand { get item(): object { return original; } } class Parent extends Grand { override accessor item: object = {}; } class Box extends Parent { get result() { return super.item; } } return new Box().result;',
      expected: false,
    },
    {
      what: 'a superclass auto-accessor storing the captured input',
      program:
        'class Grand { get item(): object { return {}; } } class Parent extends Grand { override accessor item: object = original; } class Box extends Parent { get result() { return super.item; } } return new Box().result;',
      expected: true,
    },
    {
      what: 'an uninitialized superclass auto-accessor hiding a farther getter',
      program:
        'class Grand { get item() { return original; } } class Parent extends Grand { override accessor item: object | undefined; } class Box extends Parent { get result() { return super.item; } } return new Box().result;',
      expected: false,
    },
    {
      what: 'a literal computed superclass auto-accessor hiding a farther getter',
      program:
        'class Grand { get item(): object { return original; } } class Parent extends Grand { override accessor ["item"]: object = {}; } class Box extends Parent { get result() { return super["item"]; } } return new Box().result;',
      expected: false,
    },
    {
      what: 'a value written through the inherited auto-accessor',
      program:
        'class Parent { accessor item: object = {}; } class Box extends Parent { get result() { return super.item; } } const box = new Box(); box.item = original; return box.result;',
      expected: true,
    },
    {
      what: 'a superclass auto-accessor written during construction',
      program:
        'class Parent { accessor item: object = {}; } class Box extends Parent { constructor() { super(); this.item = original; } get result() { return super.item; } } return new Box().result;',
      expected: true,
    },
    {
      what: 'a superclass getter called from a lexical arrow',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { get result() { const pick = () => super["item"]; return pick(); } } return new Box().result;',
      expected: true,
    },
    {
      what: 'a lexical arrow delegating to a fresh superclass getter',
      program:
        'class Parent { get item() { return {}; } } class Box extends Parent { get result() { const pick = () => super.item; return pick(); } } return new Box().result;',
      expected: false,
    },
    {
      what: 'a superclass getter chosen from the declaration rather than the derived prototype',
      program:
        'class Grand { get item() { return {}; } } class Parent extends Grand { get result() { return super.item; } } class Box extends Parent { get item() { return original; } } return new Box().result;',
      expected: false,
    },
    {
      what: 'a possible getter from an opaque superclass',
      program:
        'class Box extends selectedBase() { get result() { return super.item; } } return new Box().result;',
      expected: true,
    },
    {
      what: 'a possible getter from an opaque ancestor beyond a source parent',
      program:
        'class Parent extends selectedBase() {} class Box extends Parent { get result() { return super.item; } } return new Box().result;',
      expected: true,
    },
    {
      what: 'a known fresh superclass getter before an opaque ancestor',
      program:
        'class Parent extends selectedBase() { get item() { return {}; } } class Box extends Parent { get result() { return super.item; } } return new Box().result;',
      expected: false,
    },
    {
      what: 'a superclass getter on the prototype of an alternate Reflect target',
      program:
        'class Parent { get item() { return this.value; } get value() { return {}; } } class View extends Parent { get item() { return super.item; } get value() { return original; } } class Box {} return Reflect.construct(Box, [], View).item;',
      expected: true,
    },
    {
      what: 'a getter on a factory result returning a captured input',
      program:
        'class Box { get item() { return original; } } function make() { return new Box(); } return make().item;',
      expected: true,
    },
    {
      what: 'a fresh getter on a factory result',
      program:
        'class Box { get item() { return {}; } } function make() { return new Box(); } return make().item;',
      expected: false,
    },
    {
      what: 'a computed getter after a constant factory-result alias',
      program:
        'class Box { get item() { return original; } } const make = () => new Box(); const value = make(); return value["item"];',
      expected: true,
    },
    {
      what: 'a dynamically bound getter on an inherited factory-result prototype',
      program:
        'class Parent { get item() { return this.value; } get value() { return {}; } } class Box extends Parent { get value() { return original; } } function make() { return new Box(); } return make().item;',
      expected: true,
    },
    {
      what: 'a getter on either of two source factory results',
      program:
        'class Box { get item() { return original; } } class Fresh { get item() { return {}; } } function make() { if (flag) return new Box(); return new Fresh(); } return make().item;',
      expected: true,
    },
    {
      what: 'a quiet factory getter that bypasses a farther shadowed value',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { get item() { return {}; } } function make() { return new Box(); } return make().item;',
      expected: false,
    },
    {
      what: 'a source factory result after its aliased own field is deleted',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } function make() { return new Box(); } const box = make(); delete box.item; return box.item;',
      expected: true,
    },
    {
      what: 'a factory removing an own field before returning',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } function make() { const box = new Box(); const removed = Reflect.deleteProperty(box, "item"); return box; } return make().item;',
      expected: true,
    },
    {
      what: 'a retained field shadow on a source factory result',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } function make() { return new Box(); } const box = make(); return box.item;',
      expected: false,
    },
    {
      what: 'the same inherited static getter reached on a second class',
      program:
        'class Base { static get value() { const pick = () => this.slot; return pick(); } } class B extends Base { static slot = original; } class A extends Base { static get slot() { return B.value; } } return A.value;',
      expected: true,
    },
    {
      what: 'a fresh slot at the end of the same static getter on two receivers',
      program:
        'class Base { static get value() { const pick = () => this.slot; return pick(); } } class B extends Base { static slot = {}; } class A extends Base { static get slot() { return B.value; } } return A.value;',
      expected: false,
    },
  ])('traces $what', ({ program, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'getter-receiver.ts',
      `export function outer(original, flag) { ${program} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('origins of a reassigned function declaration', () => {
  it.each([
    { set: 'handler = original;', shallow: true, deep: true },
    { set: '({ value: handler } = { value: original });', shallow: true, deep: true },
    { set: 'handler = { item: original };', shallow: false, deep: true },
    { set: 'handler.item = original;', shallow: false, deep: true },
    { set: 'handler = () => original;', shallow: false, deep: false },
    { set: '', shallow: false, deep: false },
  ])('follows the values installed by $set', ({ set, shallow, deep }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'reassigned-function.ts',
      `export function outer(original) { function handler() {} ${set} return handler; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(shallow);
    expect(formalBehind(answer, true, CALLEES)).toBe(deep);
  });
});

describe('writes on the observed instance of a getter', () => {
  const box = 'class Box { saved = {}; get item() { return this.saved; } }';

  it.each([
    {
      source: `${box} const box = new Box(); box.saved = original; return box.item;`,
      deep: false,
      expected: true,
    },
    {
      source: `${box} const box = new Box(); const alias = box; alias.saved = original; return box.item;`,
      deep: false,
      expected: true,
    },
    {
      source: `${box} const box = new Box(); box.audit = original; return box.item;`,
      deep: false,
      expected: false,
    },
    {
      source: `${box} const box = new Box(); box.saved.detail = original; return box.item;`,
      deep: true,
      expected: true,
    },
    {
      source: `${box} const box = new Box(); box.saved.detail = original; return box.item;`,
      deep: false,
      expected: false,
    },
    {
      source: `${box} const box = new Box(); const before = box.item; box.saved = original; return before;`,
      deep: false,
      expected: false,
    },
    {
      source: `${box} const box = new Box(); const other = new Box(); other.saved = original; return box.item;`,
      deep: false,
      expected: false,
    },
    {
      source: `${box} class Other { get item() { return {}; } } const a = new Box(); const b = new Other(); b.saved = original; const choose = () => flag ? a : b; return choose().item;`,
      deep: false,
      expected: false,
    },
    {
      source: `${box} class Other { get item() { return {}; } } const a = new Box(); const b = new Other(); a.saved = original; const choose = () => flag ? a : b; return choose().item;`,
      deep: false,
      expected: true,
    },
    {
      source:
        'class Box { get item() { return this; } } const box = new Box(); box.saved = original; return box.item;',
      deep: true,
      expected: true,
    },
  ])('keeps matching writes in $source at deep=$deep', ({ source, deep, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'getter-written-receiver.ts',
      `export function outer(original, flag) { ${source} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, deep, CALLEES)).toBe(expected);
  });
});

describe('origin writes from methods called on an existing instance', () => {
  const box = 'class Box { item = {}; initialize() { this.item = original; } }';
  const setup = `${box} const box = new Box();`;
  const arrow =
    'class Box { item = {}; initialize = () => { this.item = original; }; } const box = new Box();';

  it.each([
    { source: `${setup} box.initialize(); return box.item;`, deep: false, expected: true },
    { source: `${setup} box.initialize(); return box;`, deep: true, expected: true },
    { source: `${setup} return box;`, deep: true, expected: false },
    { source: `${arrow} box.initialize(); return box.item;`, deep: false, expected: true },
    { source: `${arrow} return box.item;`, deep: false, expected: false },
    {
      source: `${arrow} const before = box.item; box.initialize(); return before;`,
      deep: false,
      expected: false,
    },
    {
      source: `${arrow} const other = new Box(); other.initialize(); return box.item;`,
      deep: false,
      expected: false,
    },
    {
      source:
        'class Box { item = {}; initialize = function (value) { this.item = value; }; } const box = new Box(); box.initialize(original); return box.item;',
      deep: false,
      expected: true,
    },
    {
      source:
        'class Box { item = {}; constructor() { this.initialize = () => { this.item = original; }; } } const box = new Box(); box.initialize(); return box.item;',
      deep: false,
      expected: true,
    },
    {
      source:
        'class Box { item = {}; initialize = function* () { this.item = original; }; } const box = new Box(); box.initialize(); return box.item;',
      deep: false,
      expected: false,
    },
    {
      source: `${setup} const initialize = () => box.initialize(); return box.item;`,
      deep: false,
      expected: false,
    },
    {
      source: `${setup} function initialize() { box.initialize(); } return box.item;`,
      deep: false,
      expected: false,
    },
    {
      source: `${setup} function initialize() { box.initialize(); } initialize(); initialize = () => {}; return box.item;`,
      deep: false,
      expected: true,
    },
    {
      source: `${setup} function initialize() { box.initialize(); } const before = box.item; initialize(); return before;`,
      deep: false,
      expected: false,
    },
    {
      source: `${setup} const initialize = () => box.initialize(); initialize(); return box.item;`,
      deep: false,
      expected: true,
    },
    {
      source: `${setup} const initialize = () => box.initialize(); const before = box.item; initialize(); return before;`,
      deep: false,
      expected: false,
    },
    {
      source: `${setup} const initialize = () => box.initialize(); const run = () => initialize(); run(); return box.item;`,
      deep: false,
      expected: true,
    },
    {
      source: `${setup} [].forEach(() => box.initialize()); return box.item;`,
      deep: false,
      expected: false,
    },
    {
      source: `${setup} [0].forEach(() => box.initialize()); return box.item;`,
      deep: false,
      expected: true,
    },
    {
      source: `${setup} register(() => box.initialize()); return box.item;`,
      deep: false,
      expected: true,
    },
    {
      source:
        'class Box { set item(value) {} initialize(value) { this.item = value; } } const box = new Box(); box.initialize(original); return box;',
      deep: true,
      expected: false,
    },
    {
      source:
        'class Box { set item(value) { this.saved = value; } initialize(value) { this.item = value; } } const box = new Box(); box.initialize(original); return box.saved;',
      deep: false,
      expected: true,
    },
    {
      source:
        'class Box { set item(value) { this.saved = value; } initialize(value) { this.item = value; } } const box = new Box(); box.initialize(original); return box.item;',
      deep: false,
      expected: false,
    },
    {
      source:
        'class Box { set item(value) {} initialize(value) { Object.defineProperty(this, "item", { value: {}, writable: true }); this.item = value; } } const box = new Box(); box.initialize(original); return box.item;',
      deep: false,
      expected: true,
    },
    {
      source: `${setup} const alias = box; alias["initialize"](); return box.item;`,
      deep: false,
      expected: true,
    },
    {
      source: `${setup} const before = box.item; box.initialize(); return before;`,
      deep: false,
      expected: false,
    },
    {
      source: `${setup} const other = new Box(); other.initialize(); return box.item;`,
      deep: false,
      expected: false,
    },
    {
      source:
        'class Box { item = {}; initialize(value) { this.item = value; } } const box = new Box(); box.initialize({}); return box.item;',
      deep: false,
      expected: false,
    },
    {
      source:
        'class Box { item = {}; initialize(value) { this.item = value; } } const box = new Box(); box.initialize(original); return box.item;',
      deep: false,
      expected: true,
    },
    {
      source:
        'class Box { item = {}; initialize() { this.item.detail = original; } } const box = new Box(); box.initialize(); return box.item;',
      deep: true,
      expected: true,
    },
    {
      source:
        'class Box { item = {}; initialize() { this.item.detail = original; } } const box = new Box(); box.initialize(); return box.item;',
      deep: false,
      expected: false,
    },
    {
      source:
        'class Box { item = {}; initialize() { this.item.detail = original; } } const box = new Box(); (box).initialize(); const alias = (box); return alias.item;',
      deep: false,
      expected: false,
    },
    {
      source:
        'class Box { saved = {}; initialize() { this.saved = original; } get item() { return this.saved; } } const box = new Box(); box.initialize(); return box.item;',
      deep: false,
      expected: true,
    },
  ])('traces $source at deep=$deep', ({ source, deep, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'after-construction-method-writes.ts',
      `export function outer(original) { ${source} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, deep, CALLEES)).toBe(expected);
  });
});

describe('writes through instance methods selected by a runtime key', () => {
  const setup = 'class Box { item = {}; initialize() { this.item = original; } }';
  const withArgument = 'class Box { item = {}; initialize(value) { this.item = value; } }';

  it.each([
    {
      what: 'a source method selected by an unread key',
      source: `${setup} const box = new Box(); box[action](); return box.item;`,
      expected: true,
    },
    {
      what: 'a finite key choice that can select the writing method',
      source: `${setup} const box = new Box(); box[flag ? 'initialize' : 'other'](); return box.item;`,
      expected: true,
    },
    {
      what: 'a finite key choice that selects only other methods',
      source: `${setup} const box = new Box(); box[flag ? 'audit' : 'other'](); return box.item;`,
      expected: false,
    },
    {
      what: 'a supplied argument used by the selected method',
      source: `${withArgument} const box = new Box(); box[action](original); return box.item;`,
      expected: true,
    },
    {
      what: 'an unused argument beside the selected method input',
      source: `${withArgument} const box = new Box(); box[action]({}, original); return box.item;`,
      expected: false,
    },
    {
      what: 'a default argument used by the selected method',
      source: `class Box { item = {}; initialize(value = original) { this.item = value; } }
        const box = new Box(); box[action](); return box.item;`,
      expected: true,
    },
    {
      what: 'a public own arrow field on the receiver',
      source: `class Box { item = {}; initialize = () => { this.item = original; }; }
        const box = new Box(); box[action](); return box.item;`,
      expected: true,
    },
    {
      what: 'a public inherited method on the receiver',
      source: `${setup} class Child extends Box {} const child = new Child(); child[action](); return child.item;`,
      expected: true,
    },
    {
      what: 'an override that shadows the writing base method',
      source: `${setup} class Child extends Box { initialize = () => {}; }
        const child = new Child(); child[action](); return child.item;`,
      expected: false,
    },
    {
      what: 'a lexical private method unavailable to a property key',
      source: `class Box { item = {}; #initialize() { this.item = original; } }
        const box = new Box(); box[action](); return box.item;`,
      expected: false,
    },
    {
      what: 'a lexical private callable installed during construction',
      source: `class Box {
          item = {}; #initialize;
          constructor() { this.#initialize = () => { this.item = original; }; }
        } const box = new Box(); box[action](); return box.item;`,
      expected: false,
    },
    {
      what: 'a public string key starting with the private syntax prefix',
      source: `class Box { item = {}; ['#initialize']() { this.item = original; } }
        const box = new Box(); box[action](); return box.item;`,
      expected: true,
    },
    {
      what: 'a runtime selection on another allocation',
      source: `${setup} const box = new Box(); const other = new Box(); other[action](); return box.item;`,
      expected: false,
    },
    {
      what: 'a read of an unrelated field',
      source: `${setup} const box = new Box(); box[action](); return box.audit;`,
      expected: false,
    },
    {
      what: 'an observation before the selected invocation',
      source: `${setup} const box = new Box(); const value = box.item; box[action](); return value;`,
      expected: false,
    },
    {
      what: 'a borrowed selection with the supplied receiver and argument',
      source: `${withArgument} const source = new Box(); const other = new Box();
        Reflect.apply(source[action], other, [original]); return other.item;`,
      expected: true,
    },
    {
      what: 'a borrowed selection that leaves its lookup allocation unchanged',
      source: `${withArgument} const source = new Box(); const other = new Box();
        Reflect.apply(source[action], other, [original]); return source.item;`,
      expected: false,
    },
  ])('traces $what', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'runtime-instance-method.ts',
      `export function outer(original, action, flag) { ${source} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('writes through an observed instance’s private method', () => {
  const write = '#init(v) { this.item = v; }';
  const direct = 'const b = new Box(); b.#init(original); return b.item;';

  it.each([
    { what: 'direct lexical call', member: write, body: direct, expected: true },
    {
      what: 'fresh argument',
      member: write,
      body: direct.replace('#init(original)', '#init({})'),
      expected: false,
    },
    {
      what: 'private callable installed by the constructor',
      member: '#init; constructor() { this.#init = (v) => { this.item = v; }; }',
      body: direct,
      expected: true,
    },
    {
      what: 'inherited brand with a same-named private member on the derived instance',
      member: write,
      body: 'class Child extends Box { #init(v) {} } const b = new Child(); b.#init(original); return b.item;',
      expected: true,
    },
    {
      what: 'private brand distinct from one on an unrelated receiver',
      member: write,
      body: 'class Other { item = {}; #init(v) { this.item = v; } } const b = new Other(); b.#init(original); return b.item;',
      expected: false,
    },
    {
      what: 'public string spelling of a private member',
      member: write,
      body: "const b = new Box(); b['#init'](original); return b.item;",
      expected: false,
    },
    {
      what: 'public method under the same string spelling',
      member: "#init(v) {} ['#init'](v) { this.item = v; }",
      body: "const b = new Box(); b['#init'](original); return b.item;",
      expected: true,
    },
    {
      what: 'actual receiver of a borrowed private callable',
      member: write,
      body: 'const source = new Box(); const b = new Box(); Reflect.apply(source.#init, b, [original]); return b.item;',
      expected: true,
    },
    {
      what: 'looked-up receiver of a borrowed private callable',
      member: write,
      body: 'const source = new Box(); const b = new Box(); Reflect.apply(source.#init, b, [original]); return source.item;',
      expected: false,
    },
    {
      what: 'direct lexical call from an observed instance method',
      member: `${write} run(v) { this.#init(v); }`,
      body: 'const b = new Box(); b.run(original); return b.item;',
      expected: true,
    },
  ])('uses the $what', ({ member, body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'private-instance-call.ts',
      `class Box { item = {}; ${member} static make(original) { ${body} } }`,
    );
    const [box] = parsed.sourceFile.statements;
    assert(box !== undefined && isClassDeclaration(box));
    const make = box.members.at(-1);
    assert(make !== undefined && isMethodDeclaration(make));
    const [answer] = answersOf(make);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('setter lookup and writes through returned instances', () => {
  const base = 'class Base { set item(v) { this.payload = original; } }';
  const receive = 'class Result { payload = {}; } const result = new Result();';

  it.each([
    {
      what: 'declared own data on a separate reflected lookup',
      body: `${base} class Lookup extends Base { item = {}; } ${receive}
        const lookup = new Lookup(); Reflect.set(lookup, 'item', {}, result); return result.payload;`,
      expected: false,
    },
    {
      what: 'declared own data beside an unrelated indexed property',
      body: `${base} class Lookup extends Base { item = {}; } ${receive}
        const lookup = new Lookup(); delete lookup.other;
        Reflect.set(lookup, 'item', {}, result); return result.payload;`,
      expected: false,
    },
    {
      what: 'an inherited setter on a reflected prototype with an unread key',
      body: `${base} class Child extends Base {} ${receive}
        Reflect.set(Child.prototype, key, {}, result); return result.payload;`,
      expected: true,
    },
    {
      what: 'a named setter shadowed by a non-setter on a reflected prototype',
      body: `${base} class Child extends Base { item() {} } ${receive}
        Reflect.set(Child.prototype, key, {}, result); return result.payload;`,
      expected: false,
    },
    {
      what: 'a private setter outside the public reflected names',
      body: `class Local { set #item(v) { this.payload = original; } } ${receive}
        Reflect.set(Local.prototype, key, {}, result); return result.payload;`,
      expected: false,
    },
    {
      what: 'a computed static field installed after a textually later setter',
      body: `class Box { static [key] = {}; static set item(v) { this.payload = v; } }
        Box.item = original; return Box.item;`,
      expected: true,
    },
    {
      what: 'the static setter remaining possible beside a computed data field',
      body: `class Box { static [key] = {}; static set item(v) { this.payload = v; } }
        Box.item = original; return Box.payload;`,
      expected: true,
    },
    {
      what: 'setter inputs at successive invocations of the same method',
      body: `class Box { constructor() { this.store({}); this.store(original); }
        store(v) { this.item = { data: v }; } set item({ data }) { this.payload = data; } }
        const result = new Box(); return result.payload;`,
      expected: true,
    },
    {
      what: 'fresh inputs at successive setter invocations',
      body: `class Box { constructor() { this.store({}); this.store({}); }
        store(v) { this.item = { data: v }; } set item({ data }) { this.payload = data; } }
        const result = new Box(); return result.payload;`,
      expected: false,
    },
  ])('traces $what', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'setter-origins.ts',
      `export function outer(original, key) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });

  it('keeps distinct setter bindings from successive invocations of one method', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'setter-frames.ts',
      `class Box {
      constructor(original) { this.store({}); this.store(original); }
      store(v) { this.item = { data: v }; } set item({ data }) { this.payload = data; } }`,
    );
    const [box] = parsed.sourceFile.statements;
    assert(box !== undefined && isClassDeclaration(box));
    const fields = instanceFields(box)?.filter(({ keys }) => keys[0] === 'payload');

    expect(fields).toHaveLength(2);
  });
});

describe('writes projected from the factory that returned an instance', () => {
  const writer = 'class Writer { payload = {}; initialize(v) { this.payload = v; } }';

  it.each([
    {
      what: 'a write before a factory returns its allocation',
      stored: ['original'],
      body: `${writer} function build() { const box = new Writer(); const applied = box.initialize(original); return box; }
        const result = build(); return result.payload;`,
      expected: true,
    },
    {
      what: 'a write before a nested factory returns its allocation',
      stored: ['original'],
      body: `${writer} function make() { return new Writer(); } function build() { const box = make();
        const applied = box.initialize(original); return box; } const result = build(); return result.payload;`,
      expected: true,
    },
    {
      what: 'a write on an allocation the factory does not return',
      stored: [],
      body: `${writer} function make() { return new Writer(); } function build() { const box = make();
        const applied = box.initialize(original); return make(); } const result = build(); return result.payload;`,
      expected: false,
    },
    {
      what: 'distinct arguments in separate factory executions',
      stored: ['{}'],
      body: `${writer} function build(v) { const box = new Writer(); const applied = box.initialize(v); return box; }
        build(original); const result = build({}); return result.payload;`,
      expected: false,
    },
    {
      what: 'a factory argument stored before returning its allocation',
      stored: ['original'],
      body: `${writer} function build(v) { const box = new Writer(); const applied = box.initialize(v); return box; }
        const result = build(original); return result.payload;`,
      expected: true,
    },
    {
      what: 'a direct call statement on the instance returned by a nested factory',
      stored: ['original'],
      body: `${writer} function make() { return new Writer(); } function build() { const box = make();
        box.initialize(original); return box; } const result = build(); return result.payload;`,
      expected: true,
    },
    {
      what: 'a setter write before its factory returns',
      stored: ['original'],
      body: `class Writer { set item(v) { this.payload = v; } } function build(v) {
        const box = new Writer(); box.item = v; return box; } const result = build(original); return result.payload;`,
      expected: true,
    },
    {
      what: 'a call after the factory already returned',
      stored: [],
      body: `${writer} function build() { const box = new Writer(); return box;
        box.initialize(original); } const result = build(); return result.payload;`,
      expected: false,
    },
    {
      what: 'an uncalled local function in the factory',
      stored: [],
      body: `${writer} function build() { const box = new Writer(); function later() {
        box.initialize(original); } return box; } const result = build(); return result.payload;`,
      expected: false,
    },
  ])('traces $what', ({ body, expected, stored }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'setter-factory-origins.ts',
      `export function outer(original, key) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    assert(isPropertyAccessExpression(answer));
    const fields = observedMethodFields(answer.expression, answer, false, answer.name.text);

    expect(fields.map(({ node }) => node.getText())).toStrictEqual(stored);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('borrowed methods writing to an observed instance', () => {
  const method =
    'class Box { item = {}; initialize(value) { this.item = value; } } const box = new Box();';
  const arrow =
    'class Box { item = {}; initialize = () => { this.item = original; }; } const box = new Box();';
  const borrowed =
    'class Writer { initialize(value) { this.item = value; } } class Box { item = {}; } const writer = new Writer(); const box = new Box();';

  it.each([
    {
      source:
        'class Box { item = {}; initialize() { this.item = original; } } const box = new Box(); box.initialize.call(box); return box.item;',
      expected: true,
    },
    { source: `${method} box.initialize.call(box, original); return box.item;`, expected: true },
    {
      source: `${method} box.initialize.apply(box, [original]); return box.item;`,
      expected: true,
    },
    {
      source: `${method} Reflect.apply(box.initialize, box, [original]); return box.item;`,
      expected: true,
    },
    {
      source: `${method} const args = [original]; box.initialize.apply(box, args); return box.item;`,
      expected: true,
    },
    {
      source: `${method} box.initialize.call(...[box, original]); return box.item;`,
      expected: true,
    },
    {
      source: `${borrowed} const initialize = writer.initialize; initialize.call(box, original); return box.item;`,
      expected: true,
    },
    {
      source: `${method} box.initialize.call = Function.prototype.call; box.initialize.call(box, original); return box.item;`,
      expected: true,
    },
    {
      source: `${method} box.initialize.call = () => {}; box.initialize.call(box, original); return box.item;`,
      expected: false,
    },
    {
      source: `${method} box.initialize.call(box, {}, original); return box.item;`,
      expected: false,
    },
    {
      source: `${method} const before = box.item; box.initialize.call(box, original); return before;`,
      expected: false,
    },
    {
      source: `${borrowed} writer.initialize.call(box, original); return box.item;`,
      expected: true,
    },
    {
      source: `${borrowed} writer.initialize.call(box, original); return writer.item;`,
      expected: false,
    },
    {
      source: `${arrow} const other = new Box(); box.initialize.apply(other); return box.item;`,
      expected: true,
    },
    {
      source: `${arrow} const other = new Box(); box.initialize.apply(other); return other.item;`,
      expected: false,
    },
    {
      source:
        'class Writer { initialize(value) { this.item = value; } } class Box { set item(value) { this.saved = value; } } const writer = new Writer(); const box = new Box(); writer.initialize.call(box, original); return box.saved;',
      expected: true,
    },
    {
      source:
        'class Box { item = {}; call(value) { this.item = value; } } const box = new Box(); box.call(original); return box.item;',
      expected: true,
    },
  ])('traces $source', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'borrowed-instance-methods.ts',
      `export function outer(original) { ${source} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('observed static property definitions and alternative branches', () => {
  const box = 'class Box { static item = {}; static initialize() { this.item = original; } }';

  it.each([
    {
      name: 'an unconditional method write',
      body: `${box} Box.initialize(); return Box.item;`,
      expected: true,
    },
    {
      name: 'the value stored by a returned descriptor',
      body: "function descriptor(x) { return {value: x}; } class Box { static initialize() { Object.defineProperty(this, 'item', descriptor(original)); } } Box.initialize(); return Box.item;",
      expected: true,
    },
    {
      name: 'descriptor flags beside an independent fresh stored value',
      body: "class Box { static initialize() { Object.defineProperty(this, 'item', {value: {}, enumerable: original}); } } Box.initialize(); return Box.item;",
      expected: false,
    },
    {
      name: 'a direct data definition on a class binding',
      body: "class Box {} Object.defineProperty(Box, 'item', {value: original}); return Box.item;",
      expected: true,
    },
    {
      name: 'a data definition in a static initialization block',
      body: "class Box { static { Object.defineProperty(this, 'item', {value: original}); } } return Box.item;",
      expected: true,
    },
    {
      name: 'a native descriptor payload',
      body: "class Box { static initialize() { Object.defineProperty(this, 'item', {value: original}); } } Box.initialize(); return Box.item;",
      expected: true,
    },
    {
      name: 'a descriptor selecting the fresh member rather than its sibling',
      body: 'class Box { static initialize() { Object.defineProperties(this, {item: {value: {}}, other: {value: original}}); } } Box.initialize(); return Box.item;',
      expected: false,
    },
    {
      name: 'an actual supplied inside a native descriptor',
      body: "class Box { static initialize(x) { Reflect.defineProperty(this, 'item', {value: x}); } } Box.initialize(original); return Box.item;",
      expected: true,
    },
    {
      name: 'a fresh actual supplied inside a native descriptor',
      body: "class Box { static initialize(x) { Reflect.defineProperty(this, 'item', {value: x}); } } Box.initialize({}); return Box.item;",
      expected: false,
    },
    {
      name: 'a descriptor supplied as the method argument',
      body: "class Box { static initialize(d) { Object.defineProperty(this, 'item', d); } } Box.initialize({value: original}); return Box.item;",
      expected: true,
    },
    {
      name: 'a shallow read from the opposite if arm',
      body: `${box} if (flag) Box.initialize(); else return Box.item;`,
      expected: false,
    },
    {
      name: 'a conditional expression with mutually exclusive arms',
      body: `${box} return flag ? (Box.initialize(), {}) : Box.item;`,
      expected: false,
    },
    {
      name: 'a later read outside either arm',
      body: `${box} if (flag) Box.initialize(); return Box.item;`,
      expected: true,
    },
    {
      name: 'a read and write in the same taken arm',
      body: `${box} if (flag) { Box.initialize(); return Box.item; }`,
      expected: true,
    },
    {
      name: 'a class retained between loop iterations',
      body: `${box} for (const write of flags) { if (write) Box.initialize(); else return Box.item; }`,
      expected: true,
    },
    {
      name: 'a class allocated afresh each iteration',
      body: `for (const write of flags) { ${box} if (write) Box.initialize(); else return Box.item; }`,
      expected: false,
    },
  ])('$name', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'static-property-inputs.ts',
      `export function outer(original) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('bound methods writing to an observed instance', () => {
  const setup = 'class Box { item = {}; setItem(first, second) { this.item = second; } }';
  const holder = `${setup} const box = new Box();`;
  const pair = `${holder} const other = new Box();`;

  it('shares the allocation identity of one returned instance across simple factory alternatives', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'factory-choice.ts',
      `function outer(flag) {
        class Box {} function make(label) { return new Box(label); }
        function choose() { return flag ? make('left') : make('right'); }
        return choose();
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);
    const choices = observedAllocations(answer);

    expect(choices).toHaveLength(1);
    expect(choices[0]?.result).toBe(answer);
  });

  it.each([
    {
      what: 'an initializer invoked on a fresh result from a source factory',
      source: `${setup} function make() { return new Box(); }
        const box = make(); box.setItem({}, original); return box.item;`,
      expected: true,
    },
    {
      what: 'a second fresh result returned from the same allocation expression',
      source: `${setup} function make() { return new Box(); }
        const first = make(); const second = make(); first.setItem({}, original); return second.item;`,
      expected: false,
    },
    {
      what: 'a getter reading an initialized field on a factory result',
      source: `class Box { item = {}; get read() { return this.item; }
          initialize() { this.item = original; } }
        function make() { return new Box(); } const box = make(); box.initialize(); return box.read;`,
      expected: true,
    },
    {
      what: 'the same pre-existing object returned from separate factory calls',
      source: `${holder} function make() { return box; }
        const first = make(); const second = make(); first.setItem({}, original); return second.item;`,
      expected: true,
    },
    {
      what: 'a selected instance passed through an identity factory',
      source: `${holder} function identity(value) { return value; }
        const again = identity(box); again.setItem({}, original); return box.item;`,
      expected: true,
    },
    {
      what: 'a write through two nested calls forwarding an existing instance',
      source: `${holder} function identity(value) { return value; }
        const again = identity(identity(box)); again.setItem({}, original); return box.item;`,
      expected: true,
    },
    {
      what: 'an independently supplied object beside two forwarding calls',
      source: `${pair} function identity(value) { return value; }
        identity(identity(other)).setItem({}, original); return box.item;`,
      expected: false,
    },
    {
      what: 'an instance returned by the terminating branch of a recursive helper',
      source: `${holder} function obtain(again) { if (again) return obtain(false); return box; }
        const target = obtain(flag); target.setItem({}, original); return box.item;`,
      expected: true,
    },
    {
      what: 'a different result of nested fresh factory calls',
      source: `${setup} function make() { return new Box(); } function outerMake() { return make(); }
        const first = outerMake(); const second = outerMake();
        first.setItem({}, original); return second.item;`,
      expected: false,
    },
    {
      what: 'a read taken before a method runs on a factory result',
      source: `${setup} function make() { return new Box(); }
        const box = make(); const before = box.item; box.setItem({}, original); return before;`,
      expected: false,
    },
    {
      what: 'an ordinary method writing on a mutable receiver',
      source: `${setup} let box = new Box(); box.setItem({}, original); return box.item;`,
      expected: true,
    },
    {
      what: 'one of two possible instances reached by a mutable receiver',
      source: `${pair} let target = box; if (flag) target = other;
        target.setItem({}, original); return other.item;`,
      expected: true,
    },
    {
      what: 'the fresh method of an alternative receiver on a direct call',
      source: `${holder} class Fresh { item = {}; setItem() { this.item = {}; } }
        const fresh = new Fresh(); let target = box; if (flag) target = fresh;
        target.setItem({}, original); return fresh.item;`,
      expected: false,
    },
    {
      what: 'a getter reading the method write on its own alternative receiver',
      source: `class Reads { item = {}; initialize() {} get result() { return this.item; } }
        class Writes { item = {}; initialize() { this.item = original; } get result() { return {}; } }
        let target = new Reads(); if (flag) target = new Writes();
        target.initialize(); return target.result;`,
      expected: false,
    },
    {
      what: 'the fresh method of an alternative receiver passed to its own call wrapper',
      source: `${holder} class Fresh { item = {}; setItem() { this.item = {}; } }
        const fresh = new Fresh(); let target = box; if (flag) target = fresh;
        target.setItem.call(target, {}, original); return fresh.item;`,
      expected: false,
    },
    {
      what: 'a constant bracket key keeps its call wrapper on the same receiver',
      source: `${holder} class Fresh { item = {}; setItem() { this.item = {}; } }
        const fresh = new Fresh(); let target = box; if (flag) target = fresh;
        const key = 'setItem'; const invoke = 'call';
        target[key][invoke](target, {}, original); return fresh.item;`,
      expected: false,
    },
    {
      what: 'a constant bracket key keeps its reflected method on the same receiver',
      source: `${holder} class Fresh { item = {}; setItem() { this.item = {}; } }
        const fresh = new Fresh(); let target = box; if (flag) target = fresh;
        const key = 'setItem';
        Reflect.apply(target[key], target, [{}, original]); return fresh.item;`,
      expected: false,
    },
    {
      what: 'the selected bracket method still writes on its own receiver',
      source: `${holder} class Fresh { item = {}; setItem() { this.item = {}; } }
        const fresh = new Fresh(); let target = box; if (flag) target = fresh;
        const key = 'setItem'; target[key].call(target, {}, original); return box.item;`,
      expected: true,
    },
    {
      what: 'a fresh replacement read after calling the earlier receiver',
      source: `${setup} let box = new Box(); box.setItem({}, original);
        box = new Box(); return box.item;`,
      expected: false,
    },
    {
      what: 'the source method selected on a mutable binding and borrowed by another receiver',
      source: `${setup} let from = new Box(); let to = new Box();
        from.setItem.call(to, {}, original); return to.item;`,
      expected: true,
    },
    {
      what: 'the source receiver of an ordinary method borrowed by a different mutable binding',
      source: `${setup} let from = new Box(); let to = new Box();
        from.setItem.call(to, {}, original); return from.item;`,
      expected: false,
    },
    {
      what: 'a bound receiver captured before its mutable binding changes',
      source: `${setup} let box = new Box(); const old = box;
        const run = box.setItem.bind(box, {}, original); box = new Box(); run(); return old.item;`,
      expected: true,
    },
    {
      what: 'a mutable receiver read before invoking its method',
      source: `${setup} let box = new Box(); const before = box.item;
        box.setItem({}, original); return before;`,
      expected: false,
    },
    {
      what: 'a bound instance method that captures its original input',
      source:
        'class Box { item = {}; initialize() { this.item = original; } } const box = new Box(); const initialize = box.initialize.bind(box); initialize(); return box.item;',
      expected: true,
    },
    {
      what: 'an immediately invoked binder with remaining actuals',
      source: `${holder} box.setItem.bind(box, {})(original); return box.item;`,
      expected: true,
    },
    {
      what: 'an aliased bound method retains its fixed captured input',
      source: `${holder} const write = box.setItem.bind(box, {}, original); const alias = write; alias(); return box.item;`,
      expected: true,
    },
    {
      what: 'an original binder retains the receiver across a second bind',
      source: `${pair} const write = box.setItem.bind(other, {}); const next = write.bind(box, original); next(); return other.item;`,
      expected: true,
    },
    {
      what: 'a second binder cannot change the original receiver',
      source: `${pair} const write = box.setItem.bind(other, {}); const next = write.bind(box, original); next(); return box.item;`,
      expected: false,
    },
    {
      what: 'call on a bound method preserves the effective receiver and argument order',
      source: `${pair} const write = box.setItem.bind(other, {}); write.call(box, original); return other.item;`,
      expected: true,
    },
    {
      what: 'creating a bound method never runs its body',
      source: `${holder} const write = box.setItem.bind(box, {}, original); return box.item;`,
      expected: false,
    },
    {
      what: 'a replaced binder cannot invoke the original observed method',
      source: `${holder} box.setItem.bind = () => () => {}; const write = box.setItem.bind(box, {}, original); write(); return box.item;`,
      expected: false,
    },
    {
      what: 'an unrelated bound first argument stays outside the selected field',
      source: `${holder} const write = box.setItem.bind(box, original); write({}); return box.item;`,
      expected: false,
    },
    {
      what: 'an unread bound spread preserves arguments before it',
      source: `${holder} const write = box.setItem.bind(box, {}, {}, ...args); write(original); return box.item;`,
      expected: false,
    },
    {
      what: 'an unread bound spread leaves a trailing actual possible',
      source: `${holder} const write = box.setItem.bind(box, {}, ...args); write(original); return box.item;`,
      expected: true,
    },
    {
      what: 'a read before the bound method invocation keeps the original field',
      source: `${holder} const write = box.setItem.bind(box, {}); const before = box.item; write(original); return before;`,
      expected: false,
    },
    {
      what: 'an arrow field ignores the receiver its binder supplies',
      source:
        'class Box { item = {}; initialize = () => { this.item = original; }; } const box = new Box(); const other = new Box(); const initialize = box.initialize.bind(other); initialize(); return box.item;',
      expected: true,
    },
    {
      what: 'an arrow field cannot write to a different bound receiver',
      source:
        'class Box { item = {}; initialize = () => { this.item = original; }; } const box = new Box(); const other = new Box(); const initialize = box.initialize.bind(other); initialize(); return other.item;',
      expected: false,
    },
  ])('$what', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'bound-instance-methods.ts',
      `export function outer(original) { ${source} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('writes after an async instance generator resumes', () => {
  const beforeYield = 'await 0; this.item = value; yield 0;';
  const afterYield = 'await 0; yield 0; this.item = value;';

  it.each([
    [beforeYield, 'await box.load(original).next(); return box.item;', true],
    [beforeYield, 'box.load(original).next(); return box.item;', false],
    [beforeYield, 'await box.load({}).next(); return box.item;', false],
    [
      beforeYield,
      'const other = new Box(); await other.load(original).next(); return box.item;',
      false,
    ],
    [
      beforeYield,
      'const p = box.load(original).next(); const saved = box.item; await p; return saved;',
      false,
    ],
    [
      beforeYield,
      'const p = box.load(original).next(); const done = p; await done; return box.item;',
      true,
    ],
    [afterYield, 'await box.load(original).next(); return box.item;', false],
    [afterYield, 'const it = box.load(original); await it.next(); return box.item;', false],
    [
      afterYield,
      'const it = box.load(original); await it.next(); await it.next(); return box.item;',
      true,
    ],
    [beforeYield, 'for await (const item of box.load(original)) {} return box.item;', true],
    [
      beforeYield,
      'async function run() { await box.load(original).next(); } await run(); return box.item;',
      true,
    ],
    [
      beforeYield,
      'async function run() { await box.load(original).next(); } run(); return box.item;',
      false,
    ],
    ['this.item = value; await 0; yield 0;', 'box.load(original).next(); return box.item;', true],
  ] as const)('%s %s', (body, observation, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'async-instance.ts',
      `export async function outer(original) { class Box { item = {}; async *load(value) { ${body} } } const box = new Box(); ${observation} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('writes from instance generator iteration', () => {
  const capture = '*initialize() { this.item = original; yield 0; }';
  const store = '*initialize(value) { this.item = value; yield 0; }';
  const afterYield = '*initialize(value) { yield 0; this.item = value; }';

  it.each([
    [capture, '[...box.initialize()]; return box.item;', true],
    [store, 'for (const value of box.initialize(original)) {} return box.item;', true],
    [store, 'Array.from(box.initialize({})); return box.item;', false],
    [store, 'const iterator = box.initialize(original); return box.item;', false],
    [
      store,
      'const iterator = box.initialize(original); const saved = box.item; iterator.next(); return saved;',
      false,
    ],
    [
      store,
      'const iterator = box.initialize(original); const alias = iterator; alias.next(); return box.item;',
      true,
    ],
    [store, 'const other = new Box(); [...other.initialize(original)]; return box.item;', false],
    [afterYield, 'box.initialize(original).next(); return box.item;', false],
    [
      afterYield,
      'const iterator = box.initialize(original); iterator.next(); iterator.next(); return box.item;',
      true,
    ],
    [
      afterYield,
      'const iterator = box.initialize(original); iterator.next(); const saved = box.item; iterator.next(); return saved;',
      false,
    ],
    [afterYield, '[...box.initialize(original)]; return box.item;', true],
    [store, 'function run() { [...box.initialize(original)]; } run(); return box.item;', true],
    [store, 'function run() { [...box.initialize(original)]; } return box.item;', false],
    [
      store,
      'function* run() { yield* box.initialize(original); } [...run()]; return box.item;',
      true,
    ],
    [
      afterYield,
      'function* run() { yield* box.initialize(original); } run().next(); return box.item;',
      false,
    ],
    [
      `${store} run(value) { [...this.initialize(value)]; }`,
      'box.run(original); return box.item;',
      true,
    ],
    [
      `${store} *run(value) { yield* this.initialize(value); }`,
      '[...box.run(original)]; return box.item;',
      true,
    ],
    [
      `${store} *run(value) { yield* this.initialize(value); }`,
      'box.run(original); return box.item;',
      false,
    ],
  ] as const)('%s %s', (methods, observation, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'instance-generator-writes.ts',
      `export function outer(original) { class Box { item = {}; ${methods} } const box = new Box(); ${observation} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('method writes when an iterator resumes its source generator', () => {
  const box =
    'class Box { item = {}; initialize(value) { this.item = value; } } const box = new Box();';

  it.each([
    {
      calls: 'const iterator = (function* () { box.initialize(original); })(); iterator.next();',
      answer: 'box.item',
      expected: true,
    },
    {
      calls:
        'function* run() { box.initialize(original); } const iterator = run(); const alias = iterator; alias.next();',
      answer: 'box.item',
      expected: true,
    },
    {
      calls: 'function* run() { box.initialize(original); } run().next();',
      answer: 'box.item',
      expected: true,
    },
    {
      calls:
        'function* run() { box.initialize(original); yield 0; } const iterator = run(); for (const value of iterator) { break; }',
      answer: 'box.item',
      expected: true,
    },
    {
      calls:
        'function* run() { box.initialize(original); yield 0; } for (const v of flag ? run() : []) { break; }',
      answer: 'box.item',
      expected: true,
    },
    {
      calls:
        'function* run() { box.initialize(original); } const source = flag ? [] : run(); for (const v of source) {}',
      answer: 'box.item',
      expected: true,
    },
    {
      calls: 'function* run() { box.initialize(original); } for (const v of false ? run() : []) {}',
      answer: 'box.item',
      expected: false,
    },
    {
      calls:
        'function* run() { box.initialize(original); } const source = flag ? run() : []; void source;',
      answer: 'box.item',
      expected: false,
    },
    {
      calls:
        'async function* run() { box.initialize(original); } for (const v of flag ? run() : []) {}',
      answer: 'box.item',
      expected: false,
    },
    {
      calls: 'function* run() { yield 0; box.initialize(original); } for (const value of run()) {}',
      answer: 'box.item',
      expected: true,
    },
    {
      calls:
        'function* run() { box.initialize(original); yield 0; } const before = box.item; for (const value of run()) {}',
      answer: 'before',
      expected: false,
    },
    {
      calls:
        'function* run() { box.initialize(original); yield 0; } const iterator = run(); for (const value of []) {}',
      answer: 'box.item',
      expected: false,
    },
    {
      calls: 'const iterator = (function* () { box.initialize(original); })();',
      answer: 'box.item',
      expected: false,
    },
    {
      calls: 'function* run() { box.initialize(original); } run();',
      answer: 'box.item',
      expected: false,
    },
    {
      calls:
        'function* run() { box.initialize(original); } const iterator = run(); const before = box.item; iterator.next();',
      answer: 'before',
      expected: false,
    },
    {
      calls:
        'function* run() { box.initialize(original); } const iterator = run(); const other = { next() {} }; other.next();',
      answer: 'box.item',
      expected: false,
    },
    {
      calls: 'function* run() { yield 0; box.initialize(original); } run().next();',
      answer: 'box.item',
      expected: false,
    },
    {
      calls: 'function* run() { box.initialize(original); yield 0; } run().next();',
      answer: 'box.item',
      expected: true,
    },
    {
      calls: 'function* run() { yield box.initialize(original); } run().next();',
      answer: 'box.item',
      expected: true,
    },
    {
      calls:
        'function* run() { yield 0; box.initialize(original); } const iterator = run(); const next = iterator; next.next();',
      answer: 'box.item',
      expected: false,
    },
    {
      calls:
        'function* run() { yield 0; box.initialize(original); } const iterator = run(); iterator.next(); iterator.next();',
      answer: 'box.item',
      expected: true,
    },
    {
      calls:
        'function* run() { yield 0; box.initialize(original); } const iterator = run(); iterator.next(); const before = box.item; iterator.next();',
      answer: 'before',
      expected: false,
    },
    {
      calls:
        'function write() { box.initialize(original); } function* run() { yield 0; write(); } run().next();',
      answer: 'box.item',
      expected: false,
    },
    {
      calls: 'function* run() { if (flag) yield 0; box.initialize(original); } run().next();',
      answer: 'box.item',
      expected: true,
    },
    {
      calls: 'function* run() { yield* []; box.initialize(original); } run().next();',
      answer: 'box.item',
      expected: true,
    },
    {
      calls:
        'function* run() { yield 0; box.initialize(original); } const iterator = run(); advance(iterator); iterator.next();',
      answer: 'box.item',
      expected: true,
    },
  ])('traces $calls', ({ calls, answer, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'resumed-generator-method-writes.ts',
      `export function outer(original) { ${box} ${calls} return ${answer}; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [returned] = answersOf(fn);
    assert(returned !== undefined);

    expect(formalBehind(returned, false, CALLEES)).toBe(expected);
  });
});

describe('evaluation order of a method write and a read in one expression', () => {
  it.each([
    { value: '[box.item, box.initialize()]', index: 0, expected: false },
    { value: '[box.initialize(), box.item]', index: 1, expected: true },
    { value: 'wrap(box.item, box.initialize())', index: 0, expected: false },
    { value: 'wrap(box.initialize(), box.item)', index: 1, expected: true },
    { value: 'box.initialize(box.item)', index: 0, expected: false },
  ])('traces $value at index $index', ({ value, index, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'method-write-expression-order.ts',
      `export function outer(original) { class Box { item = {}; initialize(value) { this.item = original; } } const box = new Box(); return ${value}; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);
    assert(isArrayLiteralExpression(answer) || isCallExpression(answer));
    const read = (isArrayLiteralExpression(answer) ? answer.elements : answer.arguments)[index];
    assert(read !== undefined);

    expect(formalBehind(read, false, CALLEES)).toBe(expected);
  });
});

describe('effect order across repeated reads', () => {
  it.each([
    { creation: 'const box = new Box();', each: '', expected: true },
    { creation: '', each: 'const box = new Box();', expected: false },
  ])(
    'checks whether a later method write survives another pass: $creation $each',
    ({ creation, each, expected }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'method-write-loop-order.ts',
        `export function outer(original) { class Box { item = {}; initialize() { this.item = original; } } ${creation} for (const pass of [1, 2]) { ${each} [box.item, box.initialize()]; } }`,
      );
      const [fn] = parsed.sourceFile.statements;
      assert(fn !== undefined && isFunctionDeclaration(fn));
      const loop = fn.body?.statements.at(-1);
      assert(loop !== undefined && isForOfStatement(loop) && isBlock(loop.statement));
      const statement = loop.statement.statements.at(-1);
      assert(statement !== undefined && isExpressionStatement(statement));
      assert(isArrayLiteralExpression(statement.expression));
      const [read] = statement.expression.elements;
      assert(read !== undefined);

      expect(formalBehind(read, false, CALLEES)).toBe(expected);
    },
  );
});

describe('ordinary data beside a selected prototype getter', () => {
  it.each([
    {
      body: 'class Box { other = original; get result() { return {}; } } return new Box().result;',
      expected: false,
    },
    {
      body: 'class Box { get result() { return {}; } } const box = new Box(); Object.defineProperty(box, "result", { value: original }); return box.result;',
      expected: true,
    },
    {
      body: 'class Box { get result() { return {}; } constructor() { if (flag) return {result: original}; } } return new Box().result;',
      expected: true,
    },
    {
      body: 'class Box { get result() { return {}; } } const box = flag ? new Box() : {result: original}; return box.result;',
      expected: true,
    },
    {
      body: 'class Box { get result() { return {}; } } class Other { result = original; } function make() { return flag ? new Box() : new Other(); } return make().result;',
      expected: true,
    },
  ])('reads the matching member in $body', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'getter-and-data.ts',
      `export function outer(original, flag) { ${body} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('getter answers from alternative factory constructions', () => {
  it.each([
    {
      first: 'get item() { return this.value; } get value() { return {}; }',
      second: 'get item() { return {}; } get value() { return original; }',
      expected: false,
    },
    {
      first: 'get item() { return this.value; } get value() { return original; }',
      second: 'get item() { return {}; } get value() { return {}; }',
      expected: true,
    },
    {
      first: 'get item() { return {}; } get value() { return original; }',
      second:
        'get item() { const pick = () => this.value; return pick(); } get value() { return {}; }',
      expected: false,
    },
    {
      first: 'get value() { return {}; }',
      second: 'get value() { return original; }',
      expected: true,
    },
    {
      first: 'get item() { return super.item; } get value() { return {}; }',
      second: 'get item() { return {}; } get value() { return original; }',
      expected: false,
    },
  ])('uses the constructed receiver for $first and $second', ({ first, second, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'factory-receivers.ts',
      `
      function outer(original, flag) {
        class Base { get item() { return this.value; } }
        class A extends Base { ${first} }
        class B extends Base { ${second} }
        function make() { return flag ? new A() : new B(); }
        const result = make(); return result.item;
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('getter answers on directly selected receivers', () => {
  it.each([
    {
      what: 'the getter on a mutable instance binding',
      source: 'let box = new Box(); return box.item;',
      expected: true,
    },
    {
      what: 'a getter on a replacement instance assigned before the read',
      source: 'let box = { item: {} }; if (flag) box = new Box(); return box.item;',
      expected: true,
    },
    {
      what: 'a getter on a captured mutable binding before its reassignment',
      source: 'let box = new Box(); const saved = box; box = { item: {} }; return saved.item;',
      expected: true,
    },
    {
      what: 'a getter selected by unpacking a mutable instance',
      source: 'let box = new Box(); const { item } = box; return item;',
      expected: true,
    },
    {
      what: 'an earlier getter replaced by a definite fresh object',
      source: 'let box = new Box(); box = { item: {} }; return box.item;',
      expected: false,
    },
    {
      what: 'a getter on an instance assigned only after the read',
      source: 'let box = { item: {} }; const saved = box.item; box = new Box(); return saved;',
      expected: false,
    },
    {
      what: 'a different field on a mutable instance with a getter',
      source: 'let box = new Box(); return box.other;',
      expected: false,
    },
    {
      what: 'a conditional between a constructed receiver and fresh data',
      source: 'const box = flag ? new Box() : { item: {} }; return box.item;',
      expected: true,
    },
    {
      what: 'a conditional between a constant instance alias and fresh data',
      source: 'const box = new Box(); return (flag ? {} : box)["item"];',
      expected: true,
    },
    {
      what: 'a nested condition inside a constant receiver alias',
      source: 'const box = flag ? {} : flag ? {} : new Box(); return box.item;',
      expected: true,
    },
    {
      what: 'a getter on a receiver in a statically skipped branch',
      source: 'const box = false ? new Box() : { item: {} }; return box.item;',
      expected: false,
    },
    {
      what: 'an unrelated member on a conditional receiver',
      source: 'return (flag ? new Box() : { other: {} }).other;',
      expected: false,
    },
    {
      what: 'a nullish selection after a constant undefined receiver',
      source: 'const cached = undefined; return (cached ?? new Box()).item;',
      expected: true,
    },
    {
      what: 'a possible first receiver in a logical or',
      source: 'const stored = flag ? new Box() : null; return (stored || { item: {} }).item;',
      expected: true,
    },
    {
      what: 'the possible last receiver in a logical and',
      source: 'const stored = flag && new Box(); return stored?.item;',
      expected: true,
    },
    {
      what: 'a definite object skipping the fallback of a logical or',
      source: 'return ({ item: {} } || new Box()).item;',
      expected: false,
    },
    {
      what: 'a written nullish fallback that is skipped by a non-nullish object',
      source: 'const fixed = { item: {} }; return (fixed ?? new Box()).item;',
      expected: false,
    },
    {
      what: 'a falsy logical-and receiver that skips its later construction',
      source: 'return (false && new Box()).item;',
      expected: false,
    },
  ])('reads $what', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'conditional-getter-receivers.ts',
      `function outer(original, flag) {
        class Box { get item() { return original; } }
        ${source}
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('origins of wrapped setter inputs', () => {
  it.each([
    {
      what: 'a missing object entry supplied by a setter binding default',
      write: 'this.item = {};',
      setters: 'set item({ entry = original }) { this.payload = { entry }; }',
      expected: true,
    },
    {
      what: 'a supplied object entry bypassing a setter binding default',
      write: 'this.item = { entry: {} };',
      setters: 'set item({ entry = original }) { this.payload = { entry }; }',
      expected: false,
    },
    {
      what: 'an opaque sibling cannot make a written object entry absent',
      write: 'this.item = { other: separate, entry: {} };',
      setters: 'set item({ entry = original }) { this.payload = { entry }; }',
      expected: false,
    },
    {
      what: 'an undefined object entry selecting a setter binding default',
      write: 'this.item = { entry: undefined };',
      setters: 'set item({ entry = original }) { this.payload = { entry }; }',
      expected: true,
    },
    {
      what: 'an array hole selecting a setter binding default',
      write: 'this.item = [, {}];',
      setters: 'set item([entry = original]) { this.payload = { entry }; }',
      expected: true,
    },
    {
      what: 'a default read tied to its own fresh setter binding',
      write: 'this.item = { saved: {} };',
      setters: 'set item({ saved, entry = saved }) { this.payload = { entry }; }',
      expected: false,
    },
    {
      what: 'a default for a binding the setter does not store',
      write: 'this.item = {};',
      setters: 'set item({ ignored = original, entry = {} }) { this.payload = { entry }; }',
      expected: false,
    },
    {
      what: 'a binding default selected by a forwarded setter input',
      write: 'this.item = {};',
      setters: `set item(input) { this.stage = input; }
        set stage({ entry = original }) { this.payload = { entry }; }`,
      expected: true,
    },
    {
      what: 'a fresh literal in a wrapped field',
      write: 'this.item = {};',
      setters: 'set item(input) { this.payload = { entry: input }; }',
      expected: false,
    },
    {
      what: 'a captured formal in a wrapped field',
      write: 'this.item = original;',
      setters: 'set item(input) { this.payload = { entry: input }; }',
      expected: true,
    },
    {
      what: 'a fresh value through a local alias and an array',
      write: 'this.item = {};',
      setters: 'set item(input) { const saved = input; this.payload = [saved]; }',
      expected: false,
    },
    {
      what: 'a formal assigned within the setter after a fresh input',
      write: 'this.item = {};',
      setters: 'set item(input) { input = original; this.payload = { entry: input }; }',
      expected: true,
    },
    {
      what: 'a wrapped value forwarded through two setters',
      write: 'this.item = {};',
      setters: `set item(input) { this.stage = { entry: input }; }
        set stage(input) { this.payload = { saved: input }; }`,
      expected: false,
    },
    {
      what: 'a later setter invocation reaching the same method with a retained actual',
      write: 'this.item = {}; this.item = original;',
      setters: 'set item(input) { this.commit(input); } commit(input) { this.payload = input; }',
      expected: true,
    },
    {
      what: 'a wrapped original passed through a method in the setter',
      write: 'this.item = original;',
      setters: `set item(input) { this.commit({}, input); }
        commit(other, input) { this.payload = { entry: input }; }`,
      expected: true,
    },
    {
      what: 'a wrapped fresh value passed through a method in the setter',
      write: 'this.item = {};',
      setters: `set item(input) { this.commit(original, input); }
        commit(other, input) { this.payload = { entry: input }; }`,
      expected: false,
    },
    {
      what: 'a quiet recursive helper leaves the setter instance fresh',
      write: 'this.item = {};',
      setters: `set item(input) { this.commit(input, 1); }
        commit(input, count) { this.payload = { entry: input }; if (count) this.commit(input, 0); }`,
      expected: false,
    },
    {
      what: 'the captured actual of one of two invocations of the same setter',
      write: 'this.item = original; this.item = {};',
      setters: 'set item(input) { this.payload = { entry: input }; }',
      expected: true,
    },
  ])('tracks $what', ({ write, setters, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'wrapped-setter-inputs.ts',
      `export function outer(original) {
        class Box { constructor() { ${write} } ${setters} }
        return new Box();
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, true, CALLEES)).toBe(expected);
  });
});

describe('helper assignments installed by a constructor', () => {
  it.each([
    {
      what: 'an empty own callable installed by the completed base constructor',
      body: `class Parent {
               constructor() { this.initialize = () => {}; }
               initialize() { this.item = original; }
             }
             class Child extends Parent { constructor() { super(); this.initialize(); } }`,
      expected: false,
    },
    {
      what: 'a storing callable installed by the completed base constructor',
      body: `class Parent {
               constructor() { this.initialize = () => { this.item = original; }; }
               initialize() {}
             }
             class Child extends Parent { constructor() { super(); this.initialize(); } }`,
      expected: true,
    },
    {
      what: 'a possible prototype call beside a conditional assignment',
      body: `class Parent {
               constructor() { if (flag) this.initialize = () => {}; }
               initialize() { this.item = original; }
             }
             class Child extends Parent { constructor() { super(); this.initialize(); } }`,
      expected: true,
    },
    {
      what: 'a possible early return before the base installs its helper',
      body: `class Parent {
               constructor() { if (flag) return; this.initialize = () => {}; }
               initialize() { this.item = original; }
             }
             class Child extends Parent { constructor() { super(); this.initialize(); } }`,
      expected: true,
    },
    {
      what: 'a derived own field installed after the base assignment',
      body: `class Parent { constructor() { this.initialize = () => {}; } initialize() {} }
             class Child extends Parent {
               initialize = () => { this.item = original; };
               constructor() { super(); this.initialize(); }
             }`,
      expected: true,
    },
    {
      what: 'an own assignment shadowing a more derived prototype method',
      body: `class Parent { constructor() { this.initialize = () => {}; } initialize() {} }
             class Child extends Parent {
               constructor() { super(); this.initialize(); }
               initialize() { this.item = original; }
             }`,
      expected: false,
    },
    {
      what: 'a same-constructor assignment preceding the call',
      body: `class Child {
               constructor() { this.initialize = () => {}; this.initialize(); }
               initialize() { this.item = original; }
             }`,
      expected: false,
    },
  ])('traces $what', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'installed-helpers.ts',
      `function read(original: unknown, flag: boolean) { ${body} return new Child().item; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('origins copied onto an instance through an assignment wrapper or spread', () => {
  it.each([
    { installation: 'Object.assign.call(null, this, { item: original })', expected: true },
    { installation: 'Object.assign.apply(null, [this, { item: original }])', expected: true },
    {
      installation: 'Reflect.apply(Object.assign, null, [this, { item: original }])',
      expected: true,
    },
    {
      installation: 'const copy = Object.assign.bind(null); copy(this, { item: original });',
      expected: true,
    },
    { installation: 'Object.assign.call(this, {}, { item: original })', expected: false },
    {
      installation: 'Reflect.apply(Object.assign, this, [{}, { item: original }])',
      expected: false,
    },
    {
      installation:
        'const Object = { assign() {} }; Object.assign.call(null, this, { item: original });',
      expected: false,
    },
    { installation: 'Object.assign(this, ...original)', expected: true },
    { installation: 'Object.assign(this, ...[{}, ...original])', expected: true },
    { installation: 'Object.assign(...[this, { item: original }])', expected: true },
    { installation: 'Object.assign(...[this, ...original])', expected: true },
    {
      installation:
        'const args = [this]; handOff(args); Object.assign(...args, { item: original });',
      expected: true,
    },
    {
      installation:
        'const args = [elsewhere]; args[0] = this; Object.assign(...args, { item: original });',
      expected: true,
    },
    {
      installation:
        'const args = [elsewhere]; handOff(args); Object.assign(...args, { item: original });',
      expected: false,
    },
    {
      installation:
        'const parts = []; parts.push({ item: original }); Object.assign(this, ...parts);',
      expected: true,
    },
    {
      installation: 'Object.assign(this, ...[{ item: original }])',
      expected: true,
    },
    {
      installation: 'Object.assign(elsewhere, ...original)',
      expected: false,
    },
    {
      installation: 'Object.assign(...[elsewhere, { item: original }])',
      expected: false,
    },
    {
      installation: 'const Object = { assign() {} }; Object.assign(this, ...original);',
      expected: false,
    },
  ])('retains the reachable copied value for $installation', ({ installation, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'assigned-spread.ts',
      `function outer(original: unknown) {
        class Box { constructor() { ${installation}; } }
        return new Box().item;
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('deletions through source instance methods', () => {
  it.each([
    {
      what: 'a method on a directly constructed instance',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { clear(target) { delete target.item; } } new Cleaner().clear(Box); return Box.item;',
      expected: true,
    },
    {
      what: 'a computed method on a construction alias',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } class Cleaner { clear(first, target) { Reflect.deleteProperty(target, "item"); } } const box = new Box(); const cleaner = new Cleaner(); const alias = cleaner; alias["clear"](0, box); return box.item;',
      expected: true,
    },
    {
      what: 'a method called through lexical this',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { clear(target) { delete target.item; } get result() { const self = this; self.clear(Box); return Box.item; } } return new Cleaner().result;',
      expected: true,
    },
    {
      what: 'an inherited method on an instance',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { clear(target) { delete target.item; } } class ChildCleaner extends Cleaner {} new ChildCleaner().clear(Box); return Box.item;',
      expected: true,
    },
    {
      what: 'a method called on a class prototype alias',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } class Cleaner { clear(target) { delete target.item; } } const box = new Box(); const prototype = Cleaner.prototype; prototype.clear(box); return box.item;',
      expected: true,
    },
    {
      what: 'a method called through lexical super',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { clear(target) { delete target.item; } } class ChildCleaner extends Cleaner { clear() {} get result() { super.clear(Box); return Box.item; } } return new ChildCleaner().result;',
      expected: true,
    },
    {
      what: 'a fresh snapshot before the instance method',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { clear(target) { delete target.item; } } const snapshot = Box.item; new Cleaner().clear(Box); return snapshot;',
      expected: false,
    },
    {
      what: 'a different key removed by the instance method',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { clear(target) { delete target.other; } } new Cleaner().clear(Box); return Box.item;',
      expected: false,
    },
    {
      what: 'a method override leaving the field in place',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { clear(target) { delete target.item; } } class ChildCleaner extends Cleaner { clear() {} } new ChildCleaner().clear(Box); return Box.item;',
      expected: false,
    },
    {
      what: 'an own callable field shadowing a prototype method',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { clear(target) { delete target.item; } } class ChildCleaner extends Cleaner { clear = () => {}; } new ChildCleaner().clear(Box); return Box.item;',
      expected: false,
    },
    {
      what: 'a constructor result with its own nondeleting method',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { constructor() { return { clear() {} }; } clear(target) { delete target.item; } } new Cleaner().clear(Box); return Box.item;',
      expected: false,
    },
    {
      what: 'a static method sharing the instance method name',
      program:
        'class Parent { static item = original; } class Box extends Parent { static item = {}; } class Cleaner { static clear() {} clear(target) { delete target.item; } } Cleaner.clear(Box); return Box.item;',
      expected: false,
    },
  ])('traces $what', ({ program, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'instance-method-deletions.ts',
      `export function outer(original) { ${program} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('origins in the backing slot of a superclass auto-accessor', () => {
  const parent = 'class Parent { accessor item: object = {}; }';
  const read = 'get result() { return super.item; }';

  it.each([
    {
      what: 'a fresh backing slot beside an instance field holding the input',
      program: `${parent} class Box extends Parent { audit = original; ${read} } return new Box().result;`,
      expected: false,
    },
    {
      what: 'a write to the same backing slot from the selected constructor argument',
      program: `${parent} class Box extends Parent {
        constructor(value: object, audit: object) { super(); this.audit = audit; this.item = value; }
        ${read}
      } return new Box(original, {}).result;`,
      expected: true,
    },
    {
      what: 'a fresh backing slot beside an unrelated constructor argument',
      program: `${parent} class Box extends Parent {
        constructor(value: object, audit: object) { super(); this.audit = audit; this.item = value; }
        ${read}
      } return new Box({}, original).result;`,
      expected: false,
    },
    {
      what: 'a separate same-named backing slot on the derived class',
      program: `${parent} class Box extends Parent {
        override accessor item: object = {}; constructor() { super(); this.item = original; } ${read}
      } return new Box().result;`,
      expected: false,
    },
    {
      what: 'a write on an alias reaching the inherited setter',
      program: `${parent} class Box extends Parent { ${read} }
        const box = new Box(); const alias = box; alias.item = original; return box.result;`,
      expected: true,
    },
    {
      what: 'an unrelated named alias write',
      program: `${parent} class Box extends Parent { audit: object = {}; ${read} }
        const box = new Box(); const alias = box; alias.audit = original; return box.result;`,
      expected: false,
    },
    {
      what: 'a possible backing-slot assignment at an unresolved key',
      program: `${parent} class Box extends Parent { ${read} }
        const box = new Box(); box[key] = original; return box.result;`,
      expected: true,
    },
    {
      what: 'an own property defined over the prototype accessor',
      program: `${parent} class Box extends Parent { ${read} }
        const box = new Box(); Object.defineProperty(box, 'item', { value: original }); return box.result;`,
      expected: false,
    },
    {
      what: 'a constructor definition of an own property over the prototype accessor',
      program: `${parent} class Box extends Parent {
        constructor() { super(); Object.defineProperty(this, 'item', { value: original }); } ${read}
      } return new Box().result;`,
      expected: false,
    },
    {
      what: 'an own property defined in the object reached through the accessor',
      program: `${parent} class Box extends Parent { ${read} }
        const box = new Box(); Object.defineProperty(box.item, 'leaf', { value: original }); return box.result;`,
      deep: true,
      expected: true,
    },
  ])('traces $what', ({ program, deep = false, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'super-accessor-origins.ts',
      `export function outer(original, key) { ${program} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, deep, CALLEES)).toBe(expected);
  });
});

describe('replacement objects returned by base constructors', () => {
  it.each([
    {
      what: 'a value captured inside the replacement from an explicit base call',
      program:
        'class Parent { item = {}; constructor() { return { item: original }; } } class Box extends Parent { constructor() { super(); } } return new Box().item;',
      expected: true,
    },
    {
      what: 'a replacement from an explicit call in a transitive base',
      program:
        'class Grand { constructor() { return { item: original }; } } class Parent extends Grand { constructor() { super(); } } class Box extends Parent { constructor() { super(); } } return new Box().item;',
      expected: true,
    },
    {
      what: 'a replacement from an ordinary function base',
      program:
        'function Parent() { return { item: original }; } class Box extends Parent { constructor() { super(); } } return new Box().item;',
      expected: true,
    },
    {
      what: 'the applicable default captured in a base replacement',
      program:
        'class Parent { constructor(value = original) { return { item: value }; } } class Box extends Parent { constructor() { super(); } } return new Box().item;',
      expected: true,
    },
    {
      what: 'an explicit argument avoiding a default in the base replacement',
      program:
        'class Parent { constructor(value = original) { return { item: value }; } } class Box extends Parent { constructor() { super({}); } } return new Box().item;',
      expected: false,
    },
    {
      what: 'a replacement supplied by a conditional base return',
      program:
        'class Parent { item = {}; constructor() { if (flag) return { item: original }; } } class Box extends Parent { constructor() { super(); } } return new Box().item;',
      expected: true,
    },
    {
      what: 'a base primitive result leaving the original instance',
      program:
        'class Parent { item = {}; constructor() { return 0; } } class Box extends Parent { constructor() { super(); } } return new Box().item;',
      expected: false,
    },
    {
      what: 'a return inside an uncalled helper is not a base replacement',
      program:
        'class Parent { item = {}; constructor() { function detached() { return { item: original }; } } } class Box extends Parent { constructor() { super(); } } return new Box().item;',
      expected: false,
    },
    {
      what: 'a base replacement of a reflected instance',
      program:
        'class Parent { item = {}; constructor() { return { item: original }; } } class Box extends Parent { constructor() { super(); } } return Reflect.construct(Box, []).item;',
      expected: true,
    },
  ])('traces $what', ({ program, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'base-constructor-replacements.ts',
      `export function outer(original, flag) { ${program} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('mutable instance deletion receivers', () => {
  it.each([
    ['a mutable alias of the selected allocation', 'let alias = box; delete alias.item;', true],
    ['an assignment after the declaration', 'let alias; alias = box; delete alias.item;', true],
    [
      'a captured mutable alias',
      'let alias = box; const saved = alias; alias = other; delete saved.item;',
      true,
    ],
    ['a reflected deletion', 'let alias = box; Reflect.deleteProperty(alias, "item");', true],
    [
      'one possible allocation',
      'let alias = other; if (flag) alias = box; delete alias.item;',
      true,
    ],
    ['both possible allocations', 'let alias = flag ? box : other; delete alias.item;', true],
    ['a definite replacement', 'let alias = box; alias = other; delete alias.item;', false],
    ['a later replacement', 'let alias = other; delete alias.item; alias = box;', false],
    ['an unrelated mutable receiver', 'let alias = other; delete alias.item;', false],
    ['a different own property', 'let alias = box; delete alias.other;', false],
    ['a dead conditional alias', 'let alias = false ? box : other; delete alias.item;', false],
    [
      'a captured unrelated value',
      'let alias = other; const saved = alias; alias = box; delete saved.item;',
      false,
    ],
    [
      'a selected holder field',
      'let { selected: alias } = { selected: box }; delete alias.item;',
      true,
    ],
    [
      'a different holder field',
      'let { other: alias } = { selected: box, other }; delete alias.item;',
      false,
    ],
  ] as const)('observes %s', (_name, change, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'mutable-deletion.ts',
      `function read(original) {
      class Parent { get item() { return original; } } class Box extends Parent { item = {}; }
      const box = new Box(); const other = new Box(); ${change} return box.item;
    }`,
    );
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });

  it.each([
    ['let self = this; delete self.item;', true],
    ['let self = this; self = {}; delete self.item;', false],
    ['let self = {}; if (flag) self = this; delete self.item;', true],
    ['let self = {}; const saved = self; self = this; delete saved.item;', false],
  ] as const)('observes the constructor receiver in %s', (change, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'instance-self-deletion.ts',
      `function read(original) {
      class Parent { get item() { return original; } }
      class Box extends Parent { item = {}; constructor() { super(); ${change} } }
      return new Box().item;
    }`,
    );
    const fn = parsed.sourceFile.statements[0];
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('deletion projections at the observed invocation and receiver', () => {
  it.each([
    {
      what: 'an omitted receiver uses the deletion helper’s default',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj = box) { delete obj.item; } remove(); return box.item;',
      expected: true,
    },
    {
      what: 'an undefined argument uses the deletion helper’s default',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj = box) { delete obj.item; } remove(undefined); return box.item;',
      expected: true,
    },
    {
      what: 'an unread default keeps a matching deletion possible',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj = identity(box)) { delete obj.item; } remove(); return box.item;',
      expected: true,
    },
    {
      what: 'an explicit different object bypasses the deletion default',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj = box) { delete obj.item; } remove({}); return box.item;',
      expected: false,
    },
    {
      what: 'a snapshot taken before calling the default deletion',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj = box) { delete obj.item; } const snapshot = box.item; remove(); return snapshot;',
      expected: false,
    },
    {
      what: 'a returned deletion closure that is discarded',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function makeRemoval(obj) { return () => delete obj.item; } makeRemoval(box); return box.item;',
      expected: false,
    },
    {
      what: 'a returned deletion closure invoked by its constant alias',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function makeRemoval(obj) { return () => delete obj.item; } const remove = makeRemoval(box); remove(); return box.item;',
      expected: true,
    },
    {
      what: 'a snapshot taken before invoking a returned deletion closure',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function makeRemoval(obj) { return () => delete obj.item; } const remove = makeRemoval(box); const snapshot = box.item; remove(); return snapshot;',
      expected: false,
    },
    {
      what: 'a local deletion closure that is created without a call',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function skip(obj) { const remove = () => delete obj.item; } skip(box); return box.item;',
      expected: false,
    },
    {
      what: 'a locally called deletion closure',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { const clear = () => delete obj.item; clear(); } remove(box); return box.item;',
      expected: true,
    },
    {
      what: 'an immediately invoked deletion closure',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { (() => delete obj.item)(); } remove(box); return box.item;',
      expected: true,
    },
    {
      what: 'a captured receiver deleted by an inline array callback',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { [0].forEach(() => delete obj.item); } remove(box); return box.item;',
      expected: true,
    },
    {
      what: 'a named array callback reached through a local wrapper',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { const clear = () => delete obj.item; function run() { [0].map(clear); } run(); } remove(box); return box.item;',
      expected: true,
    },
    {
      what: 'a captured deletion handed as a callback to an opaque helper',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { register(() => delete obj.item); } remove(box); return box.item;',
      expected: true,
    },
    {
      what: 'a callback discarded by a source helper',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function discard(deferred) {} function skip(obj) { discard(() => delete obj.item); } skip(box); return box.item;',
      expected: false,
    },
    {
      what: 'a find callback that visits a hole as an undefined element',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { [,].find(() => { delete obj.item; return false; }); } remove(box); return box.item;',
      expected: true,
    },
    {
      what: 'a reduction without a seed and with only one present element',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function skip(obj) { [0].reduce(() => delete obj.item); } skip(box); return box.item;',
      expected: false,
    },
    {
      what: 'a callback that receives no elements from an empty array',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { [].forEach(() => delete obj.item); } remove(box); return box.item;',
      expected: false,
    },
    {
      what: 'a callback skipped over the only hole of its array',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { [,].forEach(() => delete obj.item); } remove(box); return box.item;',
      expected: false,
    },
    {
      what: 'a deleting closure reached through another local helper',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { function clear() { delete obj.item; } function run() { clear(); } run(); } remove(box); return box.item;',
      expected: true,
    },
    {
      what: 'a recursively called wrapper with a reachable deletion',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { function clear() { delete obj.item; } function run(depth) { if (depth > 0) run(depth - 1); else clear(); } run(1); } remove(box); return box.item;',
      expected: true,
    },
    {
      what: 'an uncalled wrapper containing a call to a deletion closure',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { function clear() { delete obj.item; } function run() { clear(); } } remove(box); return box.item;',
      expected: false,
    },
    {
      what: 'a wrapper whose generator body has not been resumed',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { function clear() { delete obj.item; } function* run() { clear(); } run(); } remove(box); return box.item;',
      expected: false,
    },
    {
      what: 'a returned wrapper when it is actually called',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function makeRemoval(obj) { function clear() { delete obj.item; } return () => clear(); } const run = makeRemoval(box); run(); return box.item;',
      expected: true,
    },
    {
      what: 'a returned wrapper when no one calls it',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function makeRemoval(obj) { function clear() { delete obj.item; } return () => clear(); } makeRemoval(box); return box.item;',
      expected: false,
    },
    {
      what: 'a snapshot taken before the wrapper runs the deletion',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { function clear() { delete obj.item; } function run() { clear(); } run(); } const snapshot = box.item; remove(box); return snapshot;',
      expected: false,
    },
    {
      what: 'a generator callback whose body never runs',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function* remove(obj) { delete obj.item; } [box].forEach(remove); return box.item;',
      expected: false,
    },
    {
      what: 'a generator callback evaluates its omitted argument default',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); [box].forEach(function* (obj, index, array, ignored = delete obj.item) {}); return box.item;',
      expected: true,
    },
    {
      what: 'an async generator callback evaluates an omitted reduction argument default',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); async function* remove(acc, obj, index, array, ignored = delete obj.item) {} [box].reduce(remove, {}); return box.item;',
      expected: true,
    },
    {
      what: 'a generator does not evaluate a default for its supplied iteration index',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); [box].forEach(function* (obj, index = delete obj.item) {}); return box.item;',
      expected: false,
    },
    {
      what: 'a generator callback never reaches a default after an earlier definite throw',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function fail() { throw new Error(); } try { [box].forEach(function* (obj, index, array, first = fail(), next = delete obj.item) {}); } catch {} return box.item;',
      expected: false,
    },
    {
      what: 'a generator callback may reach a default after an earlier conditional throw',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function maybe() { if (flag) throw new Error(); } try { [box].forEach(function* (obj, index, array, first = maybe(), next = delete obj.item) {}); } catch {} return box.item;',
      expected: true,
    },
    {
      what: 'a generator callback reaches its next default after an earlier default catches an uninitialized read',
      program: `class Parent { get item() { return original; } } class Box extends Parent { item = {}; }
        const box = new Box();
        function prepare() { try { if (ready) {} } catch { return; } throw new Error(); }
        [box].forEach(function* (obj, index, array, first = prepare(), next = delete obj.item) {});
        const ready = false; return box.item;`,
      expected: true,
    },
    {
      what: 'a generator callback stops on a throw after a quiet literal condition',
      program: `class Parent { get item() { return original; } } class Box extends Parent { item = {}; }
        const box = new Box();
        function prepare() { try { if (!false) {} } catch { return; } throw new Error(); }
        try { [box].forEach(function* (obj, index, array, first = prepare(), next = delete obj.item) {}); } catch {}
        return box.item;`,
      expected: false,
    },
    {
      what: 'a generator callback stops on a throw after reading an initialized local condition',
      program: `class Parent { get item() { return original; } } class Box extends Parent { item = {}; }
        const box = new Box();
        function prepare() { const ready = false; try { if (ready) {} } catch { return; } throw new Error(); }
        try { [box].forEach(function* (obj, index, array, first = prepare(), next = delete obj.item) {}); } catch {}
        return box.item;`,
      expected: false,
    },
    {
      what: 'a comma default stops later defaults after a definite throw',
      program: `class Parent { get item() { return original; } } class Box extends Parent { item = {}; }
        const box = new Box(); function fail() { throw new Error(); }
        try { [box].forEach(function* (obj, index, array, first = (fail(), 0), next = delete obj.item) {}); } catch {}
        return box.item;`,
      expected: false,
    },
    {
      what: 'a comma default omits its unevaluated tail after a definite throw',
      program: `class Parent { get item() { return original; } } class Box extends Parent { item = {}; }
        const box = new Box(); function fail() { throw new Error(); }
        try { [box].forEach(function* (obj, index, array, first = (2, fail(), delete obj.item)) {}); } catch {}
        return box.item;`,
      expected: false,
    },
    {
      what: 'a comma default preserves a deletion before a later definite throw',
      program: `class Parent { get item() { return original; } } class Box extends Parent { item = {}; }
        const box = new Box(); function fail() { throw new Error(); }
        try { [box].forEach(function* (obj, index, array, first = (delete obj.item, fail())) {}); } catch {}
        return box.item;`,
      expected: true,
    },
    {
      what: 'a generator callback reaches its default before a later definite throw',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function fail() { throw new Error(); } try { [box].forEach(function* (obj, index, array, first = delete obj.item, next = fail()) {}); } catch {} return box.item;',
      expected: true,
    },
    {
      what: 'a TypeScript this parameter does not move the accumulator deletion onto the element',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); const seed = { item: {} }; [box].reduce(function* (this: void, acc, obj, index, array, ignored = delete acc.item) {}, seed); return box.item;',
      expected: false,
    },
    {
      what: 'a TypeScript this parameter does not move an element outside the deletion projection',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); const seed = {}; [box].reduce(function* (this: void, acc, obj, index, array, ignored = delete obj.item) {}, seed); return box.item;',
      expected: true,
    },
    {
      what: 'an empty receiver does not invoke a generator callback default',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); [].forEach(function* (obj, index, array, ignored = delete obj.item) {}); return box.item;',
      expected: false,
    },
    {
      what: 'a single seedless reduction does not invoke a generator callback default',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); [box].reduce(function* (acc, obj, index, array, ignored = delete obj.item) {}); return box.item;',
      expected: false,
    },
    {
      what: 'an ordinary callback receiving the array element',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); function remove(obj) { delete obj.item; } [box].forEach(remove); return box.item;',
      expected: true,
    },
    {
      what: 'the first present element left out of a seedless reduction callback',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const first = new Box(); const second = new Box(); [, first, second].reduce((acc, item) => { delete item.item; return acc; }); return first.item;',
      expected: false,
    },
    {
      what: 'the item reached past the seed of a seedless reduction callback',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const first = new Box(); const second = new Box(); [first, second].reduce((acc, item) => { delete item.item; return acc; }); return second.item;',
      expected: true,
    },
    {
      what: 'the last present element left out of a seedless right reduction callback',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const first = new Box(); const second = new Box(); [first, second, ,].reduceRight((acc, item) => { delete item.item; return acc; }); return second.item;',
      expected: false,
    },
    {
      what: 'the first element supplied to a reduction with an explicit seed',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const first = new Box(); const second = new Box(); [first, second].reduce((acc, item) => { delete item.item; return acc; }, {}); return first.item;',
      expected: true,
    },
    {
      what: 'a default receiver supplied by an undefined conditional arm',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); const other = {}; function remove(obj = box) { delete obj.item; } remove(flag ? undefined : other); return box.item;',
      expected: true,
    },
    {
      what: 'a defined conditional receiver beside a possible default',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); const other = new Box(); function remove(obj = box) { delete obj.item; } remove(flag ? undefined : other); return other.item;',
      expected: true,
    },
    {
      what: 'a proved defined branch that bypasses the default',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const box = new Box(); const other = {}; function remove(obj = box) { delete obj.item; } remove(true ? other : undefined); return box.item;',
      expected: false,
    },
    {
      what: 'a deletion through another call returning the shared instance',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const shared = new Box(); function get() { return shared; } const first = get(); const second = get(); delete first.item; return second.item;',
      expected: true,
    },
    {
      what: 'a snapshot taken before deleting through another shared result',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const shared = new Box(); function get() { return shared; } const first = get(); const second = get(); const snapshot = second.item; delete first.item; return snapshot;',
      expected: false,
    },
    {
      what: 'a deletion through a factory result that is a different instance',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } function get() { return new Box(); } const first = get(); const second = get(); delete first.item; return second.item;',
      expected: false,
    },
    {
      what: 'an unrelated property removed through another shared result',
      program:
        'class Parent { get item() { return original; } } class Box extends Parent { item = {}; } const shared = new Box(); function get() { return shared; } const first = get(); const second = get(); delete first.other; return second.item;',
      expected: false,
    },
  ])('traces $what', ({ program, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'deletion-projection-sites.ts',
      `export function outer(original) { ${program} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('field captures through a passed instance', () => {
  const data = 'class Box { item = {}; constructor() { fill(this, original); } }';

  it.each([
    {
      what: 'a capture detached by replacing the own field',
      body: 'const old = target.item; target.item = {}; old.entry = value;',
      expected: false,
    },
    {
      what: 'a chain of aliases detached by the same replacement',
      body: 'const old = target.item; const alias = old; target.item = {}; alias.entry = value;',
      expected: false,
    },
    {
      what: 'a replacement that runs before the capture',
      body: 'target.item = {}; const current = target.item; current.entry = value;',
      expected: true,
    },
    {
      what: 'a capture with no replacement',
      body: 'const current = target.item; current.entry = value;',
      expected: true,
    },
    {
      what: 'a captured receiver that still reaches its replaced field',
      body: 'const same = target; target.item = {}; same.item.entry = value;',
      expected: true,
    },
    {
      what: 'a capture whose field is only conditionally replaced',
      body: 'const current = target.item; if (flag) target.item = {}; current.entry = value;',
      expected: true,
    },
    {
      what: 'a capture under an accessor that can keep the old value',
      declared:
        'class Box { backing = {}; get item() { return this.backing; } set item(value) {} constructor() { fill(this, original); } }',
      body: 'const old = target.item; target.item = {}; old.entry = value;',
      expected: true,
    },
  ])('traces $what', ({ declared = data, body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'passed-instance-field-capture.ts',
      `export function outer(original, flag) { function fill(target, value) { ${body} } ${declared} return new Box(); }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, true, CALLEES)).toBe(expected);
  });
});

describe('receiver arguments from uncertain spreads', () => {
  const before = 'function fill(receiver) { receiver.payload = original; }';

  it.each([
    {
      what: 'an unknown member list does not become a receiver',
      source: `${before} class Box { constructor() { this.args = flag ? [this] : []; fill(...this.args); } }
        return new Box().args.payload;`,
      expected: false,
    },
    {
      what: 'a nested unread spread does not become an element of a written list',
      source: `${before} class Box { constructor() { this.args = read();
        const list = flag ? [...this.args] : []; fill(...list); } }
        return new Box().args.payload;`,
      expected: false,
    },
    {
      what: 'a written receiver element of a conditional spread remains possible',
      source: `${before} class Box { constructor() {
        const list = flag ? [this] : []; fill(...list); } }
        return new Box().payload;`,
      expected: true,
    },
    {
      what: 'a written receiver beyond a nested unknown spread remains possible',
      source: `${before} class Box { constructor() {
        const list = flag ? [...external, this] : []; fill(...list); } }
        return new Box().payload;`,
      expected: true,
    },
    {
      what: 'a fixed direct receiver argument keeps its field write',
      source: `${before} class Box { constructor() { fill(this); } }
        return new Box().payload;`,
      expected: true,
    },
    {
      what: 'a fixed spread receiver argument keeps its field write',
      source: `${before} class Box { constructor() { fill(...[this]); } }
        return new Box().payload;`,
      expected: true,
    },
  ])('$what', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'receiver-arguments-uncertain-spreads.ts',
      `export function outer(original, flag) { ${source} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('receiver arguments at repeated methods and spread helper calls', () => {
  it.each([
    {
      source:
        'class Box { constructor() { this.forward({}); this.forward(this); } forward(target) { this.commit(target); } commit(target) { target.item = original; } }',
      expected: true,
    },
    {
      source:
        'class Box { constructor() { this.forward({}); this.forward({}); } forward(target) { this.commit(target); } commit(target) { target.item = original; } }',
      expected: false,
    },
    {
      source:
        'function fill(box, value) { box.item = value; } class Box { constructor() { fill(...prefix, this, original); } }',
      expected: true,
    },
    {
      source:
        'function fill(box, value) { box.item = value; } class Box { constructor() { fill({}, ...prefix, this, original); } }',
      expected: false,
    },
    {
      source: `function fill(before, box) { box.item = original; }
        class Box { branch = {}; constructor() { fill(...prefix, this, this.branch); } }`,
      selected: 'branch.item',
      expected: true,
    },
    {
      source: `function fill(before, box) { box.item = original; }
        class Box { branch = {}; constructor() { fill(...prefix, this, this.branch); } }`,
      expected: true,
    },
    {
      source: `function commit(box, value) { box.item = value; }
        function fill(box, value) { commit(box, value); }
        class Box { constructor() { fill(...prefix, this, original); } }`,
      expected: true,
    },
  ])('traces a possible receiver write in $source', ({ source, selected = 'item', expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'selected-receiver-input.ts',
      `function outer(original) { ${source} return new Box().${selected}; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('lexical constructor helpers called without arguments', () => {
  it.each([
    { body: 'const save = () => { this.item = original; }; save();', expected: true },
    {
      body: 'const save = () => { this.item = original; }; const run = save; run();',
      expected: true,
    },
    { body: 'const save = () => { this.item = original; };', expected: false },
    { body: 'function save() { this.item = original; } save();', expected: false },
  ])('retains the fields initialized by $body', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'lexical-constructor-helper.ts',
      `function outer(original) { class Box { constructor() { ${body} } } return new Box().item; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('arrows in an observed receiver method', () => {
  it.each([
    { body: '(() => { this.item = original; })();', expected: true },
    { body: '((value = (this.item = original)) => {})();', expected: true },
    { body: 'const later = () => { this.item = original; };', expected: false },
  ])('observes the invocation in $body', ({ body, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'observed-method-arrow.ts',
      `export function outer(original) { class Box { item = {}; initialize() { ${body} } } const box = new Box(); box.initialize(); return box.item; }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('origins retained by helpers receiving the instance', () => {
  it.each([
    {
      name: 'captured input through a source helper',
      source: 'function initialize(target) { target.item = original; }',
      call: 'initialize(this);',
      read: 'item',
      expected: true,
    },
    {
      name: 'wrapped explicit input from a known position',
      source: 'function initialize(target, value) { target.item = { entry: value }; }',
      call: 'initialize(this, original);',
      read: 'item.entry',
      expected: true,
    },
    {
      name: 'wrapped fresh input with an unrelated formal at another position',
      source: 'function initialize(target, value, unrelated) { target.item = { entry: value }; }',
      call: 'initialize(this, {}, original);',
      read: 'item.entry',
      expected: false,
    },
    {
      name: 'wrapped explicit input inside the constructed object',
      source: 'function initialize(target, value) { target.item = { entry: value }; }',
      call: 'initialize(this, original);',
      read: '',
      expected: true,
    },
    {
      name: 'wrapped fresh input inside the constructed object',
      source: 'function initialize(target, value, unrelated) { target.item = { entry: value }; }',
      call: 'initialize(this, {}, original);',
      read: '',
      expected: false,
    },
    {
      name: 'an explicit input after an unresolved spread',
      source: `const extra = unknownValues();
        function initialize(target, value) { target.item = { entry: value }; }`,
      call: 'initialize(this, ...extra, original);',
      read: 'item.entry',
      expected: true,
    },
    {
      name: 'a fixed fresh input before an unresolved spread',
      source: `const extra = unknownValues();
        function initialize(target, value) { target.item = { entry: value }; }`,
      call: 'initialize(this, {}, ...extra, original);',
      read: 'item.entry',
      expected: false,
    },
    {
      name: 'explicit input forwarded through two helpers',
      source: `function initialize(target, value) { target.item = value; }
        function forward(target, value) { initialize(target, value); }`,
      call: 'forward(this, original);',
      read: 'item',
      expected: true,
    },
    {
      name: 'fresh input forwarded through two helpers',
      source: `function initialize(target, value) { target.item = value; }
        function forward(target, value, unrelated) { initialize(target, value); }`,
      call: 'forward(this, {}, original);',
      read: 'item',
      expected: false,
    },
  ])('$name', ({ source, call, read, expected }) => {
    using api = openTypeScript();
    const selection = read === '' ? '' : `.${read}`;
    using parsed = parseModule(
      api,
      'receiver-argument-integration.ts',
      `function outer(original) {
        ${source} class Box { constructor() { ${call} } }
        return new Box()${selection};
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, read === '', CALLEES)).toBe(expected);
  });
});

describe('wrapped rest inputs and lexical captures in receiver helpers', () => {
  const restHelper = 'function fill(target, ...values) { target.item = values; }';
  const spreadHelper = `const extra = unknownValues(); ${restHelper}`;
  const capturedHelper = `function fill(target, value = original) {
    function store(inner) { inner.item = { entry: value }; }
    store(target);
  }`;

  it.each([
    {
      name: 'a trailing rest value through native call',
      helper: restHelper,
      call: 'fill.call(null, this, 0, original);',
      expected: true,
    },
    {
      name: 'a trailing captured rest value through native bind',
      helper: restHelper,
      call: 'fill.bind(null, this, 0, original)();',
      expected: true,
    },
    {
      name: 'a rest value supplied after native bind',
      helper: restHelper,
      call: 'fill.bind(null, this, 0)(original);',
      expected: true,
    },
    {
      name: 'a leading fixed spread still supplies the native wrapper receiver',
      helper: restHelper,
      call: 'fill.call(...[null, this, 0], original);',
      expected: true,
    },
    {
      name: 'native call supplies only fresh rest values',
      helper: restHelper,
      call: 'fill.call(null, this, 0, {});',
      expected: false,
    },
    {
      name: 'native call keeps a value after an unresolved rest spread',
      helper: spreadHelper,
      call: 'fill.call(null, this, ...extra, original);',
      expected: true,
    },
    {
      name: 'native bind keeps a captured value after an unresolved rest spread',
      helper: spreadHelper,
      call: 'fill.bind(null, this, ...extra, original)();',
      expected: true,
    },
    {
      name: 'a nested helper captures a fresh supplied value',
      helper: capturedHelper,
      call: 'fill(this, {});',
      expected: false,
    },
    {
      name: 'a nested helper captures a supplied enclosing input',
      helper: capturedHelper,
      call: 'fill(this, original);',
      expected: true,
    },
    {
      name: 'a nested helper captures an enclosing defaulted input',
      helper: capturedHelper,
      call: 'fill(this);',
      expected: true,
    },
    {
      name: 'a nested helper keeps a shadowing formal separate',
      helper: `function fill(target, value) {
        function store(inner, value) { inner.item = { entry: value }; }
        store(target, {});
      }`,
      call: 'fill(this, original);',
      expected: false,
    },
  ])('$name', ({ helper, call, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'receiver-helper-origin-frames.ts',
      `function outer(original) {
        ${helper}
        class Box { constructor() { ${call} } }
        return new Box().item;
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, true, CALLEES)).toBe(expected);
  });
});

describe('wrapped inputs stored by an observed instance method', () => {
  const arrow = 'initialize = (value) => { this.item = { entry: value }; };';
  const normal = 'initialize(value, ignored) { this.item = { entry: value }; }';
  const defaulted = 'initialize = (value = original) => { this.item = { entry: value }; };';

  it.each([
    {
      what: 'a fresh argument stored by a callable field',
      member: arrow,
      work: 'box.initialize({});',
      expected: false,
    },
    {
      what: 'an enclosing formal stored by a callable field',
      member: arrow,
      work: 'box.initialize(original);',
      expected: true,
    },
    {
      what: 'an unused formal next to a fresh argument of a prototype method',
      member: normal,
      work: 'box.initialize({}, original);',
      expected: false,
    },
    {
      what: 'a supplied fresh argument bypassing an enclosing default',
      member: defaulted,
      work: 'box.initialize({});',
      expected: false,
    },
    {
      what: 'an omitted argument reading the applicable default',
      member: defaulted,
      work: 'box.initialize();',
      expected: true,
    },
    {
      what: 'a later invocation storing a distinct enclosing formal',
      member: arrow,
      work: 'box.initialize({}); box.initialize(original);',
      expected: true,
    },
  ])('traces $what', ({ member, work, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'observed-method-wrapped-inputs.ts',
      `export function outer(original) {
        class Box { item = {}; ${member} }
        const box = new Box();
        ${work}
        return box.item;
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, true, CALLEES)).toBe(expected);
  });
});

describe('writable property creation in observed methods with an omitted argument', () => {
  it.each([
    { what: 'a new own field', expected: true },
    {
      what: 'an existing setter that consumes the first assignment',
      member: 'set item(value) { this.audit = value; }',
      expected: false,
    },
    {
      what: 'an existing getter that blocks the first assignment',
      member: 'get item() { return {}; }',
      expected: false,
    },
  ])('traces a later write for $what', ({ member = '', expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'observed-method-omitted-write.ts',
      `export function outer(original) {
        class Box {
          ${member}
          fill(value) {
            try { this.item = value; } catch {}
            Object.defineProperty(this, 'item', { value: {} });
            try { this.item = original; } catch {}
          }
        }
        const box = new Box();
        box.fill();
        return box.item;
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('destructured rest inputs retained at their selected positions', () => {
  const first = 'class Box { item = {}; save(...[selected]) { this.item = selected; } }';
  const created = 'const box = new Box();';

  it.each([
    {
      what: 'an actual read shallow through a destructured rest slot',
      source: `${first} ${created} box.save(original); return box.item;`,
      deep: false,
      expected: true,
    },
    {
      what: 'an unrelated argument next to the selected fresh rest slot',
      source: `${first} ${created} box.save({}, original); return box.item;`,
      deep: true,
      expected: false,
    },
    {
      what: 'the second rest slot after a hole',
      source: `class Box { item = {}; save(...[, selected]) { this.item = selected; } }
        ${created} box.save({}, original); return box.item;`,
      deep: false,
      expected: true,
    },
    {
      what: 'a fresh field beside a retained field in the selected rest entry',
      source: `class Box { item = {}; save(...[{ selected }]) { this.item = selected; } }
        ${created} box.save({ selected: {}, ignored: original }); return box.item;`,
      deep: true,
      expected: false,
    },
    {
      what: 'an ordinary constructor helper selecting only its first rest input',
      source: `function fill(target, ...[selected]) { target.item = selected; }
        class Box { constructor() { fill(this, {}, original); } }
        return new Box().item;`,
      deep: true,
      expected: false,
    },
  ])('traces $what', ({ source, deep, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'destructured-helper-rest-origins.ts',
      `export function outer(original) { ${source} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, deep, CALLEES)).toBe(expected);
  });
});

describe('origins of selected helper arguments', () => {
  const rest = 'class Box { item = {}; save(...[selected]) { this.item = selected; } }';
  const nestedRest = 'class Box { item = {}; save(...[{ selected }]) { this.item = selected; } }';
  const method = 'class Box { item = {}; save(value) { this.item = value; } }';
  const second = 'class Box { item = {}; save(ignored, value) { this.item = value; } }';
  const defaulted = 'class Box { item = {}; save(value = original) { this.item = value; } }';

  it.each([
    {
      what: 'a nested call forwarding the second destructured rest slot',
      box: 'class Box { item = {}; save(...[, selected]) { this.commit(selected); } commit(value = {}) { this.item = value; } }',
      invoke: 'box.save(undefined, original);',
      deep: false,
      expected: true,
    },
    {
      what: 'a supplied fresh rest slot skipping a nested callee default',
      box: 'class Box { item = {}; save(...[, selected]) { this.commit(selected); } commit(value = original) { this.item = value; } }',
      invoke: 'box.save(undefined, {});',
      deep: false,
      expected: false,
    },
    {
      what: 'an absent rest slot selecting the nested callee default',
      box: 'class Box { item = {}; save(...[, selected]) { this.commit(selected); } commit(value = original) { this.item = value; } }',
      invoke: 'box.save({});',
      deep: false,
      expected: true,
    },
    {
      what: 'an unknown spread tail that can select the nested callee default',
      box: 'class Box { item = {}; save(...[, selected]) { this.commit(selected); } commit(value = original) { this.item = value; } }',
      invoke: 'box.save({}, ...opaque);',
      deep: false,
      expected: true,
    },
    {
      what: 'the length of the fresh array a pattern-bound rest formal receives',
      box: 'class Box { item = {}; save(...{ length: selected }) { this.item = selected; } }',
      invoke: 'box.save(original);',
      deep: false,
      expected: false,
    },
    {
      what: 'an excluded property in a nested object rest copy',
      box: 'class Box { item = {}; save(...[{ skip, ...selected }]) { this.item = selected; } }',
      invoke: 'box.save({ skip: original, keep: {} });',
      deep: true,
      expected: false,
    },
    {
      what: 'a retained property in a nested object rest copy',
      box: 'class Box { item = {}; save(...[{ skip, ...selected }]) { this.item = selected; } }',
      invoke: 'box.save({ skip: {}, keep: original });',
      deep: true,
      expected: true,
    },
    {
      what: 'a nested rest copy below a selected object member',
      box: 'class Box { item = {}; save(...[{ value: { skip, ...selected } }]) { this.item = selected; } }',
      invoke: 'box.save({ value: { skip: original, keep: {} }, extra: original });',
      deep: true,
      expected: false,
    },
    {
      what: 'a nested rest copy with a source-written member in its actual',
      box: 'class Box { item = {}; save(...[{ skip, ...selected }]) { this.item = selected; } }',
      invoke: 'const entry = { skip: {}, keep: {} }; entry.keep = original; box.save(entry);',
      deep: true,
      expected: true,
    },
    {
      what: 'a nested rest copy with an unread spread in its actual',
      box: 'class Box { item = {}; save(...[{ skip, ...selected }]) { this.item = selected; } }',
      invoke: 'function copy() { return { keep: original }; } box.save({ skip: {}, ...copy() });',
      deep: true,
      expected: true,
    },
    {
      what: 'a Reflect.apply that rejects a null list before running the method',
      box: defaulted,
      invoke: 'try { Reflect.apply(box.save, box, null); } catch {}',
      deep: false,
      expected: false,
    },
    {
      what: 'a Reflect.apply that rejects an alias of undefined',
      box: defaulted,
      invoke: 'const list = void 0; try { Reflect.apply(box.save, box, list); } catch {}',
      deep: false,
      expected: false,
    },
    {
      what: 'a method apply treating a null list as empty',
      box: defaulted,
      invoke: 'box.save.apply(box, null);',
      deep: false,
      expected: true,
    },
    {
      what: 'a shallow rest selection of a fresh argument',
      box: rest,
      invoke: 'box.save({ wrapped: original });',
      deep: false,
      expected: false,
    },
    {
      what: 'a deep rest selection following what the fresh argument holds',
      box: rest,
      invoke: 'box.save({ wrapped: original });',
      deep: true,
      expected: true,
    },
    {
      what: 'a shallow nested rest selection of a fresh member',
      box: nestedRest,
      invoke: 'box.save({ selected: { wrapped: original } });',
      deep: false,
      expected: false,
    },
    {
      what: 'the first position of a Reflect.apply array-like literal',
      box: method,
      invoke: 'Reflect.apply(box.save, box, { 0: original, length: 1 });',
      deep: false,
      expected: true,
    },
    {
      what: 'the second position following a missing index',
      box: second,
      invoke: 'Reflect.apply(box.save, box, { 1: original, length: 2 });',
      deep: false,
      expected: true,
    },
    {
      what: 'a missing first index without shifting the next value',
      box: method,
      invoke: 'Reflect.apply(box.save, box, { 1: original, length: 2 });',
      deep: true,
      expected: false,
    },
    {
      what: 'a default selected by a missing index',
      box: defaulted,
      invoke: 'Reflect.apply(box.save, box, { 1: {}, length: 2 });',
      deep: false,
      expected: true,
    },
    {
      what: 'named properties and indices beyond the array-like length',
      box: method,
      invoke: 'Reflect.apply(box.save, box, { 0: {}, 1: original, label: original, length: 1 });',
      deep: true,
      expected: false,
    },
    {
      what: 'an indexed argument after the bounded fixed prefix',
      box: `class Box { item = {}; save(...[${','.repeat(64)} selected]) { this.item = selected; } }`,
      invoke: 'Reflect.apply(box.save, box, { 64: original, length: 65 });',
      deep: false,
      expected: true,
    },
    {
      what: 'a fixed early argument beside a retained input beyond the prefix',
      box: method,
      invoke: 'Reflect.apply(box.save, box, { 0: {}, 64: original, length: 65 });',
      deep: true,
      expected: false,
    },
    {
      what: 'an unread array-like length retaining possible contents of the source carrier',
      box: method,
      invoke: 'Reflect.apply(box.save, box, { 0: original, length: readLength() });',
      deep: false,
      expected: true,
    },
    {
      what: 'a native apply array-like argument after a bound prefix',
      box: second,
      invoke:
        'const save = box.save.bind(box, {}); Reflect.apply(save, null, { 0: original, length: 1 });',
      deep: false,
      expected: true,
    },
  ])('traces $what', ({ box, invoke, deep, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'observed-selected-helper-arguments.ts',
      `export function outer(original) {
        ${box} const box = new Box();
        ${invoke}
        return box.item;
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, deep, CALLEES)).toBe(expected);
  });
});

describe('setter order within an assignment pattern', () => {
  const setup = 'class Box { payload = {}; set item(value) { this.payload = original; } }';

  it.each([
    {
      what: 'a later array target default sees an earlier setter',
      statement: '[box.item, snapshot = box.payload] = [{}, undefined]',
      expected: true,
    },
    {
      what: 'an earlier array target default precedes a later setter',
      statement: '[snapshot = box.payload, box.item] = [undefined, {}]',
      expected: false,
    },
    {
      what: 'a later object target default sees an earlier setter',
      statement: '({ first: box.item, later: snapshot = box.payload } = { first: {} })',
      expected: true,
    },
    {
      what: 'the assignment RHS is read before the first setter runs',
      statement: '[box.item] = [(snapshot = box.payload)]',
      expected: false,
    },
    {
      what: 'a target default is evaluated before its own setter',
      statement: '[box.item = (snapshot = box.payload)] = [undefined]',
      expected: false,
    },
    {
      what: 'a nested pattern default precedes its nested setter',
      statement: '[[box.item] = [(snapshot = box.payload)]] = [undefined]',
      expected: false,
    },
  ])('$what', ({ statement, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'observed-setter-pattern-order.ts',
      `export function outer(original) { ${setup} const box = new Box(); let snapshot;
        ${statement}; return snapshot;
      }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, false, CALLEES)).toBe(expected);
  });
});

describe('setter writes after instance construction', () => {
  const setup = 'class Box { payload = {}; set item(value) { this.payload = original; } }';
  const box = 'const box = new Box();';

  it.each([
    {
      what: 'a direct assignment invoking an instance setter',
      source: `${setup} ${box} box.item = {}; return box.payload;`,
      expected: true,
    },
    {
      what: 'a written setter input stored in a fresh wrapper',
      source: `class Box { set item(input) { this.payload = { entry: input }; } }
        ${box} box.item = original; return box.payload;`,
      deep: true,
      expected: true,
    },
    {
      what: 'a fresh setter input stays fresh when wrapped',
      source: `class Box { set item(input) { this.payload = { entry: input }; } }
        ${box} box.item = {}; return box.payload;`,
      deep: true,
      expected: false,
    },
    {
      what: 'an earlier snapshot cannot observe a later setter write',
      source: `${setup} ${box} const before = box.payload; box.item = {}; return before;`,
      expected: false,
    },
    {
      what: 'a read within the assignment right precedes setter dispatch',
      source: `${setup} ${box} let before; box.item = (before = box.payload); return before;`,
      expected: false,
    },
    {
      what: 'a setter on a different allocation',
      source: `${setup} ${box} const other = new Box(); other.item = {}; return box.payload;`,
      expected: false,
    },
    {
      what: 'an inherited setter selected through a constant alias',
      source: `${setup} class Child extends Box {} const child = new Child();
        const alias = child;
        alias.item = {};
        return child.payload;`,
      expected: true,
    },
    {
      what: 'an initialized data field shadowing an inherited setter',
      source: `${setup} class Child extends Box { item = {}; } const child = new Child();
        child.item = {}; return child.payload;`,
      expected: false,
    },
    {
      what: 'an own descriptor installed before the assignment blocking the setter',
      source: `${setup} ${box}
        Object.defineProperty(box, 'item', { value: {}, writable: true, configurable: true });
        box.item = {}; return box.payload;`,
      expected: false,
    },
    {
      what: 'a descriptor targeting one of two separate allocations',
      source: `${setup} ${box} const other = new Box();
        Object.defineProperty(flag ? box : other, 'item', { value: {}, writable: true });
        box.item = {}; return box.payload;`,
      expected: true,
    },
    {
      what: 'a descriptor with an unread alternative target',
      source: `${setup} ${box}
        Object.defineProperty(flag ? box : outside, 'item', { value: {}, writable: true });
        box.item = {}; return box.payload;`,
      expected: true,
    },
    {
      what: 'a descriptor assured to target the allocation through either alias',
      source: `${setup} ${box} const alias = box;
        Object.defineProperty(flag ? box : alias, 'item', { value: {}, writable: true });
        box.item = {}; return box.payload;`,
      expected: false,
    },
    {
      what: 'deletion of an own descriptor restoring the inherited setter',
      source: `${setup} ${box}
        Object.defineProperty(box, 'item', { value: {}, writable: true, configurable: true });
        delete box.item;
        box.item = {}; return box.payload;`,
      expected: true,
    },
    {
      what: 'a setter invoked only when a local helper is called',
      source: `${setup} ${box}
        function initialize() { box.item = {}; }
        initialize(); return box.payload;`,
      expected: true,
    },
    {
      what: 'an assignment in an uncalled local helper',
      source: `${setup} ${box}
        function initialize() { box.item = {}; }
        return box.payload;`,
      expected: false,
    },
    {
      what: 'a direct Reflect.set invoking an instance setter',
      source: `${setup} ${box} Reflect.set(box, 'item', {}); return box.payload;`,
      expected: true,
    },
    {
      what: 'a setter reached with an omitted normalized input',
      source: `class Box { fill(value) { this.item = value; }
        set item(value) { this.payload = original; } }
        ${box} box.fill.apply(box, { length: 1 }); return box.payload;`,
      expected: true,
    },
    {
      what: 'a missing input forwarded through a setter stays originless',
      source: `class Box { fill(value) { this.item = value; }
        set item(value) { this.payload = value; } }
        ${box} box.fill.apply(box, { length: 1 }); return box.payload;`,
      expected: false,
    },
    {
      what: 'the conditional reflected lookup can use its separate instance setter',
      source: `class Writer { set item(value) { this.payload = original; } }
        class Box { payload = {}; item = {}; } ${box} const writer = new Writer();
        Reflect.set(flag ? box : writer, 'item', {}, box); return box.payload;`,
      expected: true,
    },
    {
      what: 'the conditional reflected lookup can use its same instance setter',
      source: `${setup} ${box} const other = { item: {} };
        Reflect.set(flag ? box : other, 'item', {}, box); return box.payload;`,
      expected: true,
    },
    {
      what: 'a definitely unselected reflected lookup does not invoke its setter',
      source: `class Writer { set item(value) { this.payload = original; } }
        class Box { payload = {}; item = {}; } ${box} const writer = new Writer();
        Reflect.set(true ? box : writer, 'item', {}, box); return box.payload;`,
      expected: false,
    },
    {
      what: 'a reflected prototype setter running on the fourth argument',
      source: `class Target { set item(input) { this.payload = { entry: original }; } }
        class Box { item = {}; payload = {}; } ${box}
        Reflect.set(Target.prototype, 'item', {}, box); return box.payload;`,
      deep: true,
      expected: true,
    },
    {
      what: 'a reflected setter leaving its lookup object untouched',
      source: `${setup} ${box} const other = new Box();
        Reflect.set(box, 'item', {}, other); return box.payload;`,
      expected: false,
    },
    {
      what: 'a reflected data write not invoking the separate receiver setter',
      source: `${setup} ${box}
        Reflect.set({ item: {} }, 'item', {}, box); return box.payload;`,
      expected: false,
    },
    {
      what: 'a direct reflected write shadowed by an installed descriptor',
      source: `${setup} ${box}
        Object.defineProperty(box, 'item', { value: {}, writable: true });
        Reflect.set(box, 'item', {}); return box.payload;`,
      expected: false,
    },
  ])('traces $what', ({ source, deep = false, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'observed-setter-origins.ts',
      `export function outer(original) { ${source} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, deep, CALLEES)).toBe(expected);
  });
});

describe('field writes on the instance returned by a factory', () => {
  const writer = 'class Box { item = {}; store(v) { this.item = v; } }';
  const branches = `${writer} function build(flag) { const box = new Box();`;

  it.each([
    { given: '{}', expected: ['original'] },
    { given: '{ v: {}, extra: original }', expected: ['{}'] },
    { given: '{ v: [original] }', expected: ['[original]'] },
    { given: '{ v: undefined }', expected: ['original'] },
    {
      given: 'options',
      setup: 'const options = { v: {} }; options.v = original;',
      pattern: '{ v }',
      expected: ['original'],
    },
    {
      given: 'alias',
      setup: 'const options = { v: {} }; const alias = options; options.v = original;',
      pattern: '{ v }',
      expected: ['original'],
    },
    {
      given: 'options',
      setup: 'const options = { v: original }; options.v = {};',
      pattern: '{ v }',
      expected: ['{}'],
    },
    {
      given: 'options',
      setup: 'const options = { v: {} }; options.v = undefined;',
      expected: ['original'],
    },
    {
      given: 'options',
      setup: 'const options = { v: {} }; if (flag) options.v = original;',
      pattern: '{ v }',
      expected: ['{}', 'original'],
    },
    {
      given: 'options',
      setup: 'const options = { v: {} }; options.other = original;',
      expected: ['{}'],
    },
    {
      given: 'options',
      setup: 'const options = { v: {} };',
      after: 'options.v = original;',
      expected: ['{}'],
    },
    {
      given: 'options',
      setup: 'const options = { nested: { v: {} } }; options.nested.v = original;',
      pattern: '{ nested: { v } }',
      expected: ['original'],
    },
    {
      given: '{ nested: options }',
      setup: 'const options = { v: {} }; options.v = original;',
      pattern: '{ nested: { v } }',
      expected: ['original'],
    },
    {
      given: 'options',
      setup: 'const options = [ {} ]; options[0] = original;',
      pattern: '[v]',
      expected: ['original'],
    },
  ])(
    'selects the compound field binding from $given',
    ({ given, expected, setup = '', after = '', pattern = '{ v = original }' }) => {
      using api = openTypeScript();
      using parsed = parseModule(
        api,
        'factory-field-binding.ts',
        `export function outer(original) {
      ${writer} function build(${pattern}) {
        const box = new Box(); box.store({ data: v }); return box;
      } ${setup} const result = build(${given}); ${after} return result.item;
    }`,
      );
      const [fn] = parsed.sourceFile.statements;
      assert(fn !== undefined && isFunctionDeclaration(fn));
      const [answer] = answersOf(fn);
      assert(answer !== undefined && isPropertyAccessExpression(answer));
      const [field] = observedMethodFields(answer.expression, answer, true, answer.name.text);
      assert(field?.collectionFrame && isObjectLiteralExpression(field.node));
      const [entry] = field.node.properties;
      assert(entry !== undefined && isPropertyAssignment(entry) && isIdentifier(entry.initializer));
      const values = framedFormalValues(entry.initializer, field.collectionFrame);

      expect(values.map(({ value }) => value.getText())).toStrictEqual(expected);
    },
  );

  it.each([
    {
      what: 'a write on an early exit that returns another instance',
      source: `${branches}
      if (flag) { box.store(original); return new Box(); } return box; } const result = build(flag); return result.item;`,
      expected: false,
    },
    {
      what: 'a write on the returning branch',
      source: `${branches}
      if (flag) { box.store(original); return box; } return new Box(); } const result = build(flag); return result.item;`,
      expected: true,
    },
    {
      what: 'a continuing alternative inside the writing branch',
      source: `${branches}
      if (flag) { box.store(original); if (other) return new Box(); } return box; } const result = build(flag); return result.item;`,
      expected: true,
    },
    {
      what: 'an exclusive else branch returning the written instance',
      source: `${branches}
      if (flag) { box.store(original); } else { return box; } return new Box(); } const result = build(flag); return result.item;`,
      expected: false,
    },
    {
      what: 'updated caller options selected into a returned field',
      source: `${writer} function build({ v }) { const box = new Box(); box.store({ data: v }); return box; }
        const options = { v: {} }; options.v = original; const result = build(options); return result.item;`,
      expected: true,
    },
    {
      what: 'a compound value containing a fresh factory argument',
      source: `${writer} function build(v) {
      const box = new Box(); box.store({ data: v }); return box; } const result = build({}); return result.item;`,
      expected: false,
    },
    {
      what: 'a compound value containing its actual caller-owned argument',
      source: `${writer} function build(v) {
      const box = new Box(); box.store({ data: v }); return box; } const result = build(original); return result.item;`,
      expected: true,
    },
    {
      what: 'a nested factory returning a field with a fresh argument',
      source: `${writer} function make(v) {
      const box = new Box(); box.store([v]); return box; } function build(arg) { return make(arg); } const result = build({}); return result.item;`,
      expected: false,
    },
    {
      what: 'a nested factory returning a field with a caller-owned argument',
      source: `${writer} function make(v) {
      const box = new Box(); box.store([v]); return box; } function build(arg) { return make(arg); } const result = build(original); return result.item;`,
      expected: true,
    },
    {
      what: 'both returning invocation frames feeding one compound field',
      source: `${writer} function make(v) {
      const box = new Box(); box.store([v]); return box; } function build() {
      return flag ? make(original) : make({}); } const result = build(); return result.item;`,
      expected: true,
    },
    {
      what: 'a missing object member with a captured binding default',
      source: `${writer} function build({ v = original }) { const box = new Box(); box.store({ data: v }); return box; }
        const result = build({}); return result.item;`,
      expected: true,
    },
    {
      what: 'a supplied object member skips its binding default',
      source: `${writer} function build({ v = original }) { const box = new Box(); box.store({ data: v }); return box; }
        const result = build({ v: {} }); return result.item;`,
      expected: false,
    },
    {
      what: 'a destructured value supplied in the caller frame',
      source: `${writer} function build({ v = {} }) { const box = new Box(); box.store({ data: v }); return box; }
        const result = build({ v: original }); return result.item;`,
      expected: true,
    },
    {
      what: 'a nested array-element fallback within the factory frame',
      source: `${writer} function build(fallback, { list: [v = fallback] }) {
        const box = new Box(); box.store({ data: v }); return box; }
        const result = build(original, { list: [] }); return result.item;`,
      expected: true,
    },
    {
      what: 'a fresh nested array-element fallback within the factory frame',
      source: `${writer} function build(fallback, { list: [v = fallback] }) {
        const box = new Box(); box.store({ data: v }); return box; }
        const result = build({}, { list: [] }); return result.item;`,
      expected: false,
    },
    {
      what: 'data retained by an object rest binding',
      source: `${writer} function build({ ...v }) { const box = new Box(); box.store({ data: v }); return box; }
        const result = build({ entry: original }); return result.item;`,
      expected: true,
    },
    {
      what: 'a possibly missing member of an opaque input',
      source: `${writer} function build({ v = original }) { const box = new Box(); box.store({ data: v }); return box; }
        const result = build(external()); return result.item;`,
      expected: true,
    },
    {
      what: 'a default used inside the returned compound field',
      source: `${writer} function build(v = original) {
      const box = new Box(); box.store({ data: v }); return box; } const result = build(); return result.item;`,
      expected: true,
    },
  ])('traces $what', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'returned-fields.ts',
      `export function outer(original) { ${source} }`,
    );
    const [fn] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    const [answer] = answersOf(fn);
    assert(answer !== undefined);

    expect(formalBehind(answer, true, CALLEES)).toBe(expected);
  });
});
