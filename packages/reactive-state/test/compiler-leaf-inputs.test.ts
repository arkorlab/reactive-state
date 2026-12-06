import {
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isFunctionDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { candidatesOf } from '../src/compiler/class-candidates.ts';
import { reflectSetPublications } from '../src/compiler/commonjs-set-publications.ts';
import { borrowedArgumentAt } from '../src/compiler/cross-call-arguments.ts';
import { discardedRead } from '../src/compiler/discarded-binding-read.ts';
import { environmentArrayLikeInputs } from '../src/compiler/environment-arraylike-inputs.ts';
import { importedEnvironmentHandoff } from '../src/compiler/environment-imported-handoffs.ts';
import { environmentConstructedProxySources } from '../src/compiler/environment-proxy-construction.ts';
import { environmentRevocableSources } from '../src/compiler/environment-revocable-source.ts';
import { eventPromiseRaceInputs } from '../src/compiler/event-promise-race-inputs.ts';
import { eventThisReceiver } from '../src/compiler/event-this-receivers.ts';
import { yieldedAnswers, yieldsUnmapped } from '../src/compiler/generator-yields.ts';
import { written } from '../src/compiler/member-writes.ts';
import { deferredBody } from '../src/compiler/method-deferred.ts';
import { unknownMethod } from '../src/compiler/method-uncertainty.ts';
import { quietFormDataRead } from '../src/compiler/multipart-constructor-history.ts';
import { nativeObjectInput } from '../src/compiler/native-object-inputs.ts';
import { possibleLiteralGetter } from '../src/compiler/possible-getter-sources.ts';
import { borrowedLookup } from '../src/compiler/render-regexp-borrowed-lookup.ts';
import { regexpCapturedCallback } from '../src/compiler/render-regexp-callback-alias.ts';
import { rememberSuperMethods, superMethodsOf } from '../src/compiler/super-methods.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { prototypeArguments } from '../src/compiler/write-prototype-arguments.ts';
import { reflectedSetMembers } from '../src/compiler/write-reflect-members.ts';

function inspect(source: string, check: (file: SourceFile) => void): void {
  using api = openTypeScript();
  using parsed = parseModule(api, 'inputs.ts', source);
  check(parsed.sourceFile);
}

function nodesOf<Value extends Node>(root: Node, select: (node: Node) => node is Value): Value[] {
  const nodes: Value[] = [];
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (select(node)) nodes.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return nodes;
}

describe('source-known array-like environment inputs', () => {
  it.each([
    {
      fixture: "read({ length: '2.9', 0: first, 1: second, 2: extra })",
      expected: ['first', 'second'],
    },
    {
      fixture: "const size = '2'; read({ length: size, 0: first, 1: second })",
      expected: ['first', 'second'],
    },
    {
      fixture: 'read({ length: 3, 2: third, 0: first, 1: second })',
      expected: ['first', 'second', 'third'],
    },
    {
      fixture: 'read({ length: 3, 0x0: first, 1e0: second, 2.0: third })',
      expected: ['first', 'second', 'third'],
    },
    { fixture: "read({ length: 'unknown', 0: first })", expected: [] },
    { fixture: 'read({ length: true, 0: first, 1: extra })', expected: ['first'] },
    { fixture: 'read({ length: null, 0: first })', expected: [] },
    { fixture: 'read({ length: size, 0: first })', expected: undefined },
  ])('reads the numeric source entries in $fixture', ({ fixture, expected }) => {
    inspect(fixture, (file) => {
      const read = nodesOf(file, isCallExpression)[0];
      const list = read?.arguments[0];
      assert(list !== undefined);

      expect(environmentArrayLikeInputs(list)?.map((entry) => entry.getText())).toStrictEqual(
        expected,
      );
    });
  });
});

describe('source-written value consumption', () => {
  it.each([
    { fixture: 'typeof item;', discarded: true },
    { fixture: 'read(typeof item);', discarded: true },
    { fixture: 'read(item);', discarded: false },
  ])('classifies the binding read in $fixture', ({ fixture, discarded }) => {
    inspect(fixture, (file) => {
      const item = nodesOf(file, isIdentifier).find((node) => node.text === 'item');
      assert(item !== undefined);

      expect(discardedRead(item)).toBe(discarded);
    });
  });

  it('counts a shorthand assignment target as written and its default as read', () => {
    inspect('({ item = fallback } = source);', (file) => {
      const names = nodesOf(file, isIdentifier);
      const item = names.find((node) => node.text === 'item');
      const fallback = names.find((node) => node.text === 'fallback');
      assert(item !== undefined && fallback !== undefined);

      expect(written(item)).toBe(true);
      expect(written(fallback)).toBe(false);
    });
  });

  it.each([
    { fixture: 'await values();', deferred: true },
    { fixture: 'return await values();', deferred: false },
  ])('checks whether the caller discards its generator in $fixture', ({ fixture, deferred }) => {
    inspect(`function* values() { yield 1; } async function collect() { ${fixture} }`, (file) => {
      const generator = nodesOf(file, isFunctionDeclaration).find(
        (node) => node.name?.text === 'values',
      );
      const call = nodesOf(file, isCallExpression)[0];
      assert(generator !== undefined && call !== undefined);

      expect(deferredBody(generator, call) !== undefined).toBe(deferred);
    });
  });
});

describe('immutable callable aliases', () => {
  it.each([
    { fixture: 'const{ fn } = api; fn(input);', handed: true },
    { fixture: 'for (const fn = api.fn; ready; ) { fn(input); }', handed: true },
    { fixture: 'let fn = api.fn; fn(input);', handed: false },
  ])('follows an imported handoff through $fixture', ({ fixture, handed }) => {
    inspect(`import * as api from './api.ts'; ${fixture}`, (file) => {
      const fn = nodesOf(file, isCallExpression)[0];
      assert(fn !== undefined);

      expect(
        importedEnvironmentHandoff(fn, (node) => isIdentifier(node) && node.text === 'input'),
      ).toBe(handed);
    });
  });

  it.each([
    { fixture: 'for (const Make = FormData; ready; ) { void Make; }', quiet: true },
    { fixture: 'for (const Make = FormData; ready; ) { consume(Make); }', quiet: false },
  ])('classifies the native constructor alias in $fixture', ({ fixture, quiet }) => {
    inspect(fixture, (file) => {
      const alias = nodesOf(file, isIdentifier).find((node) => node.text === 'FormData');
      assert(alias !== undefined);

      expect(quietFormDataRead(alias)).toBe(quiet);
    });
  });
});

describe('source argument selections', () => {
  it('keeps source-written race elements after an opaque spread', () => {
    inspect('Promise.race([first, ...unread, ...[known], last]);', (file) => {
      const race = nodesOf(file, isCallExpression)[0];
      assert(race !== undefined);

      expect(eventPromiseRaceInputs(race).map((value) => value.getText())).toStrictEqual([
        'first',
        'known',
        'last',
      ]);
    });
  });

  it('keeps named and unplaced borrowed argument sources', () => {
    inspect('const tuple = [first]; tuple[0] = changed; read(...tuple);', (file) => {
      const read = nodesOf(file, isCallExpression)[0];
      assert(read !== undefined);
      const selected = borrowedArgumentAt(read, 0);
      const tuple = selected.find(({ value }) => value.getText() === 'tuple');
      assert(tuple !== undefined);
      const { keys } = tuple;

      expect(selected).toHaveLength(3);
      expect(selected.map(({ value }) => value.getText())).toStrictEqual(
        expect.arrayContaining(['first', 'changed', 'tuple']),
      );
      expect(keys).toStrictEqual([undefined]);
    });
  });

  it.each([
    { fixture: 'Reflect.construct.call(...inputs)', expected: undefined },
    { fixture: 'Reflect.construct.apply(...inputs)', expected: undefined },
    { fixture: 'Reflect.construct(Proxy, [target, {}])', expected: ['target'] },
    { fixture: 'helper.apply(...inputs)', expected: [] },
  ])('preserves proxy construction certainty in $fixture', ({ fixture, expected }) => {
    inspect(fixture, (file) => {
      const call = nodesOf(file, isCallExpression)[0];
      assert(call !== undefined);

      expect(
        environmentConstructedProxySources(call, ['item'])?.map(({ value }) => value.getText()),
      ).toStrictEqual(expected);
    });
  });

  it.each([
    'const make = Proxy.revocable.bind(null, target); make.call(null, {});',
    'const make = Proxy.revocable.bind(null); make.apply(null, [target, {}]);',
    'const make = Proxy.revocable.bind(null, target); Reflect.apply(make, null, [{}]);',
  ])('follows a bound revocable proxy source in %s', (fixture) => {
    inspect(fixture, (file) => {
      const call = nodesOf(file, isCallExpression)[0];
      assert(call !== undefined);

      const sources = environmentRevocableSources(call, ['proxy', 'item']);
      const source = sources?.[0];
      assert(source !== undefined);
      const { value, keys } = source;

      expect(sources).toHaveLength(1);
      expect(value.getText()).toBe('target');
      expect(keys).toStrictEqual(['item']);
    });
  });

  it('does not follow a replaced revocable proxy callable', () => {
    inspect(
      'let make = Proxy.revocable.bind(null, target); make = other; make.call(null, {});',
      (file) => {
        const call = nodesOf(file, isCallExpression)[0];
        assert(call !== undefined);

        expect(environmentRevocableSources(call, ['proxy', 'item'])).toStrictEqual([]);
      },
    );
  });
});

describe('source-written getter and callback selections', () => {
  it.each([
    { copy: 'set value(next) { other = next; }', original: false },
    { copy: 'get other() { return read(); }', original: true },
  ])('checks replacement of an own getter by a spread of $copy', ({ copy, original }) => {
    inspect(`const object = { get value() { return original; }, ...{ ${copy} } };`, (file) => {
      const object = nodesOf(file, isObjectLiteralExpression)[0];
      assert(object !== undefined);

      expect(possibleLiteralGetter(object, 'value', undefined) !== undefined).toBe(original);
    });
  });

  it.each([
    { mutates: '', original: true },
    { mutates: 'lookup = replacement;', original: false },
  ])('reads a bound lookup with subsequent writes $mutates', ({ mutates, original }) => {
    inspect(
      `let lookup = Object.prototype.__lookupGetter__.bind(target, 'value'); ${mutates} lookup();`,
      (file) => {
        const call = nodesOf(file, isCallExpression)[0];
        assert(call !== undefined);

        expect(borrowedLookup(call) !== undefined).toBe(original);
      },
    );
  });

  it.each([
    { fixture: 'const { pick } = { pick: selected };', original: true },
    { fixture: 'const [pick] = [selected];', original: true },
    { fixture: 'const [, pick] = [selected, other];', original: false },
  ])('follows the selected callback in $fixture', ({ fixture, original }) => {
    inspect(`const selected = () => 1; ${fixture} consume(pick);`, (file) => {
      const fn = nodesOf(file, isArrowFunction)[0];
      const arg = nodesOf(file, isCallExpression)[0]?.arguments[0];
      assert(fn !== undefined && arg !== undefined);

      expect(regexpCapturedCallback(arg, fn)).toBe(original);
    });
  });
});

describe('source-written class origins and lexical homes', () => {
  it.each([
    {
      binding: 'const { Base } = { Base: class Literal {}, other: class Wrong {} };',
      expected: ['Literal'],
    },
    { binding: 'const { Original: Base = class Default {} } = {};', expected: ['Default'] },
    {
      binding: 'const { Base = class Default {} } = { Base: class Literal {} };',
      expected: ['Literal'],
    },
    {
      binding: 'let [Base] = [class First {}]; [Base] = [class Later {}];',
      expected: ['First', 'Later'],
    },
  ])('selects possible classes through $binding', ({ binding, expected }) => {
    inspect(`${binding} consume(Base);`, (file) => {
      const value = nodesOf(file, isCallExpression)[0]?.arguments[0];
      assert(value !== undefined);
      const classes = candidatesOf(value).values.filter((choice) => isClassExpression(choice));

      expect(new Set(classes.map((choice) => choice.name?.text))).toStrictEqual(new Set(expected));
    });
  });

  it('uses the object method’s super when it is nested in a class method', () => {
    inspect(
      'class Base {} class Owner extends Base { read() { return { read() { return super.read; } }; } }',
      (file) => {
        const owner = nodesOf(file, isClassDeclaration).find((node) => node.name?.text === 'Owner');
        const access = nodesOf(file, isExpression).find(
          (node) => node.kind === SyntaxKind.SuperKeyword,
        )?.parent;
        assert(owner !== undefined && access !== undefined);
        const methods = new Map<string, Node>([['read', owner]]);
        rememberSuperMethods(methods, owner);
        const first = superMethodsOf(methods, access)?.[0];
        assert(first !== undefined);

        expect(unknownMethod(first, 'read')).toBe(true);
        expect(first.has('read')).toBe(false);
      },
    );
  });

  it.each([
    { fixture: 'class Input extends Event { [this.timeStamp]() {} }', native: false },
    { fixture: 'class Input extends Event { @record(this.timeStamp) read() {} }', native: false },
    {
      fixture: 'class Input extends Event { read(@record(this.timeStamp) value: unknown) {} }',
      native: false,
    },
    { fixture: 'class Input extends Event { read() { return this.timeStamp; } }', native: true },
    {
      fixture:
        'class Outer extends Event { read() { return class Input { [this.timeStamp]() {} }; } }',
      native: true,
    },
    {
      fixture:
        "function read() { const Input = class extends Event { timeStamp = 0; get value() { return this.timeStamp; } }; return new Input('x').value; }",
      native: false,
    },
    {
      fixture:
        "function read() { const Input = class extends Event { timeStamp = 0; get value() { return this.timeStamp; } }; expose(Input); return new Input('x').value; }",
      native: true,
    },
  ])('classifies the Event receiver in $fixture', ({ fixture, native }) => {
    inspect(fixture, (file) => {
      const receiver = nodesOf(file, isExpression).find(
        (node) => node.kind === SyntaxKind.ThisKeyword,
      );
      assert(receiver !== undefined);

      expect(eventThisReceiver(receiver)).toBe(native);
    });
  });

  it('reads a yield in a class key while excluding a nested generator body', () => {
    inspect(
      'function* read() { const own = input; class Inner { [yield own]() {} *nested() { yield skipped; } } }',
      (file) => {
        const generator = nodesOf(file, isFunctionDeclaration)[0];
        assert(generator !== undefined);

        expect(yieldedAnswers(generator).map((value) => value.getText())).toStrictEqual(['own']);
        expect(yieldsUnmapped(generator)).toBe(true);
      },
    );
  });
});

describe('fixed native invocation inputs', () => {
  it.each([
    { fixture: 'Reflect.construct(Object, [input])', keeps: true },
    { fixture: 'Reflect.construct(Object, [input], Object)', keeps: true },
    {
      fixture: 'const/* alias */Ctor = Object; Reflect.construct(Object, [input], Ctor);',
      keeps: true,
    },
    { fixture: 'Reflect.construct(Object, [input], candidate)', keeps: true },
    { fixture: 'Reflect.construct(Object, [input], undefined)', keeps: false },
    { fixture: 'Reflect.construct(Object, [input], Array)', keeps: false },
    {
      fixture: 'Reflect.apply(Reflect.construct, Reflect, [Object, [input], Array])',
      keeps: false,
    },
  ])('selects the Object input in $fixture', ({ fixture, keeps }) => {
    inspect(fixture, (file) => {
      const call = nodesOf(file, isCallExpression)[0];
      assert(call !== undefined);

      expect(nativeObjectInput(call)?.getText()).toBe(keeps ? 'input' : undefined);
    });
  });

  it.each([
    { fixture: 'Object.setPrototypeOf.apply(null)', expected: [] },
    { fixture: 'Object.setPrototypeOf.apply(null, null)', expected: [] },
    { fixture: 'Object.setPrototypeOf.apply(null, undefined)', expected: [] },
    { fixture: 'Object.setPrototypeOf.apply(...inputs)', expected: undefined },
    { fixture: 'Reflect.apply(Object.setPrototypeOf, null, undefined)', expected: undefined },
  ])('classifies the argument list in $fixture', ({ fixture, expected }) => {
    inspect(fixture, (file) => {
      const call = nodesOf(file, isCallExpression)[0];
      assert(call !== undefined);

      expect(prototypeArguments(call)).toStrictEqual(expected);
    });
  });

  it.each([
    { receiver: '', expected: ['target'] },
    { receiver: ', explicit', expected: ['explicit'] },
    { receiver: ', undefined', expected: [] },
    { receiver: ', null', expected: [] },
  ])('classifies the raw installation with receiver $receiver', ({ receiver, expected }) => {
    inspect(`Reflect.set(target, 'status', value${receiver});`, (file) => {
      const call = nodesOf(file, isCallExpression)[0];
      assert(call !== undefined);

      expect(reflectedSetMembers(call).map(({ target }) => target.getText())).toStrictEqual(
        expected,
      );
    });
  });

  it.each([
    { target: 'Object.create({ set status(value) { consume(value); } })', publishes: false },
    { target: 'Object.preventExtensions({})', publishes: false },
    { target: 'Object.preventExtensions({ status: 0 })', publishes: true },
    { target: 'Object.create({ status: 0 })', publishes: true },
  ])('selects a raw data publication target in $target', ({ target, publishes }) => {
    inspect(`Reflect.set(${target}, 'status', value);`, (file) => {
      const call = nodesOf(file, isCallExpression)[0];
      assert(call !== undefined);

      expect(reflectSetPublications(call, call.arguments, () => [])).toHaveLength(
        Number(publishes),
      );
    });
  });
});
