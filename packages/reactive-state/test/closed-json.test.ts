import { describe, expect, it } from 'vitest';

import { firstLine } from '../src/compiler/bounded.ts';
import { closedNonJson } from '../src/compiler/closed-json.ts';
import { ofStart, sourceOf } from './support/server-part.ts';

/**
 * The closed rule of what a state the authority starts may be of, and what a dynamic site's element
 * is given (`closed-json.ts`), each row asked of it: what it refuses, at which code; what it takes,
 * where it would refuse what is right if it read further; and what it takes and leaves to the run
 * time, which the analyses that answered before it, deleted, refused.
 */

/** A state's first value, `start`, after what the server part declares `before` it. */
interface Row {
  readonly before?: string;
  /** The code it is refused of, where that is not the whole. */
  readonly named?: string;
  readonly start: string;
  readonly what: string;
}

/** What it refuses, as the analyses before it did. */
const REFUSED: readonly Row[] = [
  { start: 'undefined', what: '`undefined`' },
  { start: 'void 0', what: '`void`' },
  { start: 'NaN', what: '`NaN`' },
  { start: 'Infinity', what: '`Infinity`' },
  { start: '-Infinity', what: 'a sign before either' },
  { start: '() => 1', what: 'an arrow function' },
  { start: 'function () { return 1; }', what: 'a function' },
  { start: 'async () => 1', what: 'an `async` function' },
  { start: 'class {}', what: 'a class' },
  { start: 'new Date(0)', what: 'a `new`' },
  { start: 'new Array(3)', what: 'a `new` of a list' },
  { start: '/x/u', what: 'a pattern' },
  { start: '1n', what: 'an integer of `BigInt`' },
  { start: '-1n', what: 'a sign before one' },
  { start: 'BigInt(1)', what: 'a call of `BigInt`' },
  { start: "Symbol('x')", what: 'a call of `Symbol`' },
  { start: "Symbol.for('x')", what: 'a call of `Symbol.for`' },
  { start: 'Symbol.iterator', what: 'a symbol of the language' },
  { named: 'undefined', start: '(undefined as any)!', what: 'one in parentheses, asserted' },
  { named: 'NaN', start: '[1, NaN]', what: 'a list’s element' },
  { named: 'undefined', start: '[undefined]', what: 'a list’s element of `undefined`' },
  { named: '', start: '[1, , 2]', what: 'a list’s hole' },
  { named: 'NaN', start: '[...[NaN]]', what: 'an element of a list spread in a list' },
  { named: 'NaN', start: '{ a: NaN }', what: 'an object’s entry' },
  { named: 'NaN', start: '{ NaN }', what: 'a shorthand’s' },
  { named: '() => 1', start: '{ a: [{ b: () => 1 }] }', what: 'an entry’s element’s entry' },
  { named: 'NaN', start: '{ ...{ a: NaN } }', what: 'an entry of an object spread in an object' },
  { named: 'NaN', start: '{ a: NaN, b: 1 }', what: 'an entry another follows' },
  { named: 'run() { return 1; }', start: '{ run() { return 1; } }', what: 'a method' },
  { named: 'get a() { return 1; }', start: '{ get a() { return 1; } }', what: 'a getter' },
  { named: 'set a(value: number) {}', start: '{ set a(value: number) {} }', what: 'a setter' },
  { named: 'undefined', start: "id === '' ? undefined : 1", what: 'an arm, of a comparison' },
  { named: 'undefined', start: 'id.length > 0 ? undefined : 1', what: 'an arm, of a relation' },
  { named: 'undefined', start: '(id.length > 0) ? undefined : 1', what: 'one in parentheses' },
  { named: 'undefined', start: '!id.length ? undefined : 1', what: 'an arm, of what `!` answers' },
  {
    named: 'undefined',
    start: 'id.length && first > 0 ? undefined : 1',
    what: 'an arm, of what `&&` answers',
  },
  { named: 'NaN', start: 'id.length ? 1 : NaN', what: 'the other arm, of a member' },
  { named: 'NaN', start: 'id.length ? NaN : undefined', what: 'the first arm of two' },
  { named: 'NaN', start: '[NaN, undefined]', what: 'the first element of two' },
  { named: 'NaN', start: '{ a: NaN, b: () => 1 }', what: 'the first entry of two' },
  { named: 'undefined', start: '[id.length ? undefined : 1]', what: 'an element’s arm' },
  { named: 'undefined', start: 'id.length && undefined', what: 'what `&&` answers last' },
  { named: 'undefined', start: 'id.length || undefined', what: 'what `||` answers last' },
  { named: 'undefined', start: 'id.length ?? undefined', what: 'what `??` answers last' },
  { named: 'undefined', start: 'undefined && 1', what: 'what `&&` answers first' },
  { named: 'NaN', start: 'NaN ?? 1', what: 'what `??` answers first' },
];

/** What it takes, as the analyses before it did. */
const TAKEN: readonly Row[] = [
  { start: 'null', what: '`null`' },
  { start: "['a', -1, true]", what: 'a text, a number and a truth' },
  { start: '{ a: undefined, b: void 0 }', what: 'an entry of `undefined`, which JSON leaves out' },
  { start: 'helper(first)', what: 'a call' },
  { before: 'const NaN = 0;', start: 'NaN', what: 'a name the server part declares' },
  { start: 'NaN || 1', what: 'what `||` answers no falsy left of' },
  { start: 'undefined ?? 1', what: 'what `??` answers no `undefined` left of' },
  { start: '(id, undefined)', what: 'what a comma answers' },
  { start: 'id.length !== undefined', what: 'what a comparison with `undefined` answers' },
  {
    before: 'const ON = true;',
    start: 'ON ? 1 : undefined',
    what: 'an arm a constant keeps from running',
  },
  {
    before: 'const ON = true;',
    start: 'ON ? 1 : [id.length ? undefined : 1]',
    what: 'an arm within one a constant keeps from running',
  },
  {
    before: 'const OFF = false;',
    start: 'OFF && NaN',
    what: 'what `&&` a constant keeps from running',
  },
  { start: '{ a: NaN, a: 1 }', what: 'an entry a later one takes the place of' },
  { start: '{ a: NaN, ...{ a: 1 } }', what: 'one a spread object’s takes the place of' },
  { start: '{ ...{ a: NaN }, a: 1 }', what: 'a spread object’s a later one takes the place of' },
  {
    before: 'const DEFAULTS = { a: 1 };',
    start: '{ a: NaN, ...DEFAULTS }',
    what: 'one a constant spread takes the place of',
  },
  {
    before: "const KEY = 'a';",
    start: '{ a: NaN, [KEY]: 1 }',
    what: 'one a key the code computes takes the place of',
  },
];

/** What it takes, and the analyses before it refused. */
const LOOSENED: readonly Row[] = [
  {
    before: 'const start = () => 1;',
    start: 'start',
    what: 'a constant’s function',
  },
  {
    before: 'const start = undefined;',
    start: 'start',
    what: 'a constant’s `undefined`',
  },
  { before: 'const start = NaN;', start: 'start', what: 'a constant’s `NaN`' },
  { start: 'first / 0', what: 'a division by zero' },
  { start: "Number('x')", what: 'what a conversion answers' },
  { start: 'Number.NaN', what: 'a member of a global that is no finite number' },
  { start: 'Math', what: 'a global object' },
  { start: "JSON.parse('{')", what: 'a call that throws' },
  { start: 'Promise.resolve(1)', what: 'a promise a call answers' },
  {
    before: 'const made = () => new Proxy({}, {});',
    start: 'made()',
    what: 'a Proxy a call answers',
  },
  { start: 'Object.setPrototypeOf([1], [])', what: 'an array a call gives another prototype' },
  { start: 'Infinity || 1', what: 'what `||` answers first' },
  { start: 'first ? undefined : 1', what: 'an arm, of a name' },
  { start: 'id || undefined', what: 'what `||` answers last, of a name' },
  {
    before: 'const row = { id };',
    start: '{ a: NaN, ...row }',
    what: 'an entry before a spread of no object written there',
  },
  { start: '[...new Set([1])]', what: 'a spread of no list written there' },
  {
    start: '{ __proto__: { a: 1 } }',
    what: 'a prototype written as an entry',
  },
  {
    before: 'const dateOf = (at: number) => new Date(at);',
    start: 'dateOf(first)',
    what: 'a date a helper answers',
  },
  {
    before: 'const labelOf = (at: number) => (text: string) => text + at;',
    start: 'labelOf(first)',
    what: 'a function a helper answers',
  },
  {
    before: 'const load = async (at: number) => at;',
    start: 'load(first)',
    what: 'a promise an `async` helper answers',
  },
  {
    before: 'const since = new Date(0);',
    start: '{ since, first }',
    what: 'a constant’s date, in an object',
  },
  { start: '[first].map(async (each) => each)', what: 'a list of promises a method makes' },
  { start: '[first].find((each) => each > 1)', what: 'what a search may not find' },
  { start: '[first].at(2)', what: 'an element past a list’s last' },
  { start: 'id.match(/a/)', what: 'what a pattern matched' },
  { start: '[first].values()', what: 'an iterator' },
  { start: 'structuredClone(new Date(0))', what: 'a copy of a date' },
  { start: 'JSON.stringify(undefined)', what: 'the text of `undefined`' },
  { start: "'x'.trim", what: 'a method read and not called' },
  { start: "new Date('x').getTime()", what: 'the time of a date of none' },
  { start: 'Object.freeze({ run: () => 1 })', what: 'an object a call freezes' },
  {
    before: "const draft = { id };\nObject.defineProperty(draft, 'hidden', { value: 1 });",
    start: 'draft',
    what: 'a constant given a property that is not enumerable',
  },
  {
    start: "(decodeURIComponent('%'), id)",
    what: 'a call that throws, what it answers discarded',
  },
  {
    before: "const fail = (): number => { throw new Error('x'); };",
    start: 'fail()',
    what: 'a helper that throws',
  },
];

/** What is asked of an object's entry, as a dynamic site's value is: `undefined` is no refusal. */
const ENTRIES: readonly (readonly [start: string, named: string | undefined])[] = [
  ['undefined', undefined],
  ['void 0', undefined],
  ["id === '' ? undefined : 1", undefined],
  ['undefined && 1', undefined],
  ['id.length || undefined', undefined],
  ['id.length ?? undefined', undefined],
  ['[undefined]', 'undefined'],
  ['NaN', 'NaN'],
  ['() => 1', '() => 1'],
];

/** What it finds of a row's value, or of it as an object's `entry`: the code it names, and why. */
function answerOf({ before = '', start }: Pick<Row, 'before' | 'start'>, entry = false) {
  return ofStart(sourceOf(before, start), (_state, value) => {
    const found = closedNonJson(value, entry);
    return found && { named: firstLine(found.at), why: found.why };
  });
}

describe('the closed rule of what no JSON holds', () => {
  it.each(REFUSED)('refuses $what', (row) => {
    expect(answerOf(row)).toStrictEqual({ named: row.named ?? row.start, why: 'no JSON holds' });
  });

  it.each(TAKEN)('takes $what', (row) => {
    expect(answerOf(row)).toBeUndefined();
  });

  it.each(LOOSENED)('leaves to the run time what the analyses refused: $what', (row) => {
    expect(answerOf(row)).toBeUndefined();
  });

  it.each(ENTRIES)('answers of `%s` as an entry', (start, named) => {
    expect(answerOf({ start }, true)?.named).toBe(named);
  });
});
