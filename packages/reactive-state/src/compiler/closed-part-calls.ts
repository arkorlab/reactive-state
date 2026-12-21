import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isExpression,
  isObjectLiteralExpression,
  isTaggedTemplateExpression,
  type NewExpression,
  type Node,
  SyntaxKind,
  type TemplateSpan,
} from 'typescript/ast';

import { globalOf } from './bounded.ts';
import { comparesAt } from './closed-browser.ts';
import { answersJson, exportCalled } from './closed-imported.ts';
import { globalCallee, isMember, LIST_FROM, memberName } from './closed-kept-carried.ts';
import {
  type Answering,
  ANSWERING_FUNCTIONS,
  ANSWERING_WRITES,
  ANSWERS,
  HOOKED_READERS,
  HOOKS,
  MATCHING,
  READERS,
  READING_CLASSES,
  READING_NAMESPACES,
  SEEKING,
  WRITING_FUNCTIONS,
} from './closed-kept-lists.ts';
import { ANY, type Held, isItself, placed } from './closed-part-places.ts';
import { goes, handedTo, kept, READ, type Steps, written } from './closed-part-steps.ts';
import { type Parts } from './closed-parts.ts';
import { flagsOf } from './closed-whole.ts';
import { insideOf } from './uses.ts';

/**
 * What a call, a construction or a tag does with what it is handed that holds a part of a constant,
 * as the closed rule of what a module keeps between calls follows it (`closed-part-uses.ts`): by the
 * name of what it calls, where the code calls a function of the language's, of the platform's or of
 * React's, or a method of any value, that only reads what it is handed, or answers it, or what it
 * holds (`closed-kept-lists.ts`), or an export of a package's the compile has read that only reads
 * it or makes what holds none of it out of reach (`closed-makers.ts`); Drizzle's calls write
 * nothing they are handed. A call of anything else keeps what it is
 * handed.
 */

/** A call, and what holds `held` that it is handed at `place`. */
interface Handed {
  readonly call: CallExpression;
  readonly held: readonly Held[];
  readonly place: number;
}

/** The places `ANSWERING_FUNCTIONS` names, as the parts are held at them; and `Reflect.set`'s receiver. */
const PLACES = { each: ANY.index, member: ANY.member, receiver: 3, second: '1' } as const;

/** Whether `value`, a reader's second argument, is none, or a list of keys: nothing it calls or takes. */
function isKeyList(value: Expression | undefined): boolean {
  const second = value === undefined ? undefined : insideOf(value);
  return (
    second === undefined ||
    isArrayLiteralExpression(second) ||
    second.kind === SyntaxKind.NullKeyword ||
    globalOf(second) === 'undefined'
  );
}

/** Whether the function `global`, which `call` calls, only reads what it is handed at `place`. */
function readsAlone(call: CallExpression, global: string, place: number): boolean {
  const [space = '', member] = global.split('.', 2);
  if (READERS.has(global)) {
    return !HOOKED_READERS.has(global) || place > 0 || isKeyList(call.arguments[1]);
  }
  return member !== undefined && (READING_NAMESPACES.has(space) || space === 'Intl');
}

/** What `answering` answers of what it is handed first, which holds `held`. */
function answerOf(answering: Answering, held: readonly Held[], parts: Parts): readonly Held[] {
  let found = held;
  for (const place of answering.from) {
    found = parts.read(found, PLACES[place]);
  }
  for (const place of answering.to.toReversed()) {
    found = placed(PLACES[place], found);
  }
  return found;
}

/** Of `Object.assign`, what it is handed past the first: copied into that. */
function assignedSteps({ call, held }: Handed, parts: Parts): Steps {
  const [target] = call.arguments;
  const copy = parts.opened(held);
  // A copy into a value the code writes there is one made anew; into any other, it holds it on.
  return target !== undefined && isObjectLiteralExpression(insideOf(target))
    ? goes(call, copy)
    : kept(call, copy);
}

/**
 * Of `Reflect.apply`, what it is handed second: the `this` of the function it is handed first, which
 * that function may write, `Reflect.apply(Array.prototype.push, list, [x])`.
 */
function appliedSteps({ call, held }: Handed): Steps {
  return [...written(call, held), ...kept(call, held)];
}

/** Of a call of `global`, a function of the language's or of the platform's. */
function globalSteps(handed: Handed, global: string, parts: Parts): Steps {
  const { call, held, place } = handed;
  // What the language's function writes, the value it is given first or `Reflect.set`'s receiver, is
  // written in place; and so the document a module loads as the code runs (`closed-part-uses.ts`).
  const isTarget = place === 0 || (place === PLACES.receiver && global === 'Reflect.set');
  if (isTarget && WRITING_FUNCTIONS.has(global)) {
    const answers = place === 0 && ANSWERING_WRITES.has(global);
    return [...written(call, held), ...(answers ? goes(call, held) : READ)];
  }
  if (global === 'Object.assign') {
    return assignedSteps(handed, parts);
  }
  if (global === 'Reflect.apply' && place === 1) {
    return appliedSteps(handed);
  }
  const answering = place === 0 ? ANSWERING_FUNCTIONS.get(global) : undefined;
  if (answering === undefined) {
    return readsAlone(call, global, place) ? READ : kept(call, held);
  }
  const answer = goes(call, answerOf(answering, held, parts));
  const [, callback] = call.arguments;
  if (callback === undefined || answering.hands !== true) {
    return answer;
  }
  // `Array.from` answers what the function does, which is followed from there.
  const each = handedTo(callback, 0, parts.read(held, ANY.index), call);
  return global === LIST_FROM ? each : [...each, ...answer];
}

/** Of a call of the hook `name` of React's. */
function hookSteps({ call, held, place }: Handed, name: string): Steps {
  const { at, handed, hands } = HOOKS.get(name) ?? {};
  if (handed !== place) {
    return kept(call, held);
  }
  const starts = hands === undefined ? undefined : call.arguments[hands];
  return [
    ...(starts === undefined ? READ : handedTo(starts, 0, held, call)),
    ...goes(call, at === undefined ? held : placed(at, held)),
  ];
}

/** Whether `held` is a pattern of the flag `g`, which text's methods start anew whatever moved it. */
function isRestarted(held: Held): boolean {
  const { part } = held;
  return typeof part !== 'string' && isItself(held) && flagsOf(part)?.includes('g') === true;
}

/**
 * Of a call of the method `callee` of any value, which is handed what holds `held`: none of the
 * language's, where the code shows what it is called of holds a function of its name of its own, or
 * it is made so it may hold any, `getApi().includes(LIST)`, `this.includes(LIST)`.
 */
function argumentSteps({ call, held, place }: Handed, callee: Expression, parts: Parts): Steps {
  const name = memberName(callee) ?? '';
  if (isMember(callee) && parts.ownsHandedMethod(callee.expression, name)) {
    return kept(call, held);
  }
  if (name === 'concat') {
    return goes(call, parts.flattened(held));
  }
  if (place === 1 && ANSWERS.get(name) === 'reduced') {
    const [callback] = call.arguments;
    const handed = callback === undefined ? READ : handedTo(callback, 0, held, call);
    return [...handed, ...goes(call, held)];
  }
  // `Object.prototype.hasOwnProperty.call(LABELS, key)` asks; any other function borrowed may write
  // its `this`.
  const isBorrowing = (name === 'call' || name === 'apply') && isMember(callee);
  const borrowed = isBorrowing ? insideOf(callee.expression) : undefined;
  const asks = borrowed !== undefined && memberName(borrowed) === 'hasOwnProperty';
  if (place === 0 && borrowed !== undefined && !asks) {
    return [...written(call, held), ...kept(call, held)];
  }
  const reads =
    asks || SEEKING.has(name) || (MATCHING.has(name) && held.every((each) => isRestarted(each)));
  return reads ? READ : kept(call, held);
}

/** What a call does with what holds `held`, which `at`, its callee or one of its arguments, is. */
export function callSteps(
  at: Node,
  call: CallExpression,
  held: readonly Held[],
  parts: Parts,
): Steps {
  const place = isExpression(at) ? call.arguments.indexOf(at) : -1;
  const callee = insideOf(call.expression);
  if (place === -1) {
    return kept(call, held);
  }
  if (
    parts.isDrizzle(call) ||
    comparesAt(callee, place) ||
    parts.calls.keepsNone(callee) ||
    answersJson(callee)
  ) {
    return READ;
  }
  const handed = { call, held, place };
  const global = globalCallee(callee);
  if (global !== undefined) {
    return globalSteps(handed, global, parts);
  }
  const { from, name = '' } = exportCalled(callee) ?? {};
  if (from !== undefined) {
    return from === 'react' ? hookSteps(handed, name) : kept(call, held);
  }
  return isMember(callee) ? argumentSteps(handed, callee, parts) : kept(call, held);
}

/** What a construction does with what holds `held`, which `at`, its class or an argument, is. */
export function constructionSteps(
  at: Node,
  made: NewExpression,
  held: readonly Held[],
  parts: Parts,
): Steps {
  const name = made.expression === at ? undefined : globalCallee(made.expression);
  if (name === 'Map' || name === 'Set') {
    const each = parts.read(held, ANY.index);
    // A `Map` is read as a list of pairs made anew, of the keys and the values it is made of.
    return goes(made, placed(ANY.index, name === 'Map' ? parts.opened(each) : each));
  }
  const reads = name !== undefined && (READING_CLASSES.has(name) || name.startsWith('Intl.'));
  return reads ? READ : kept(made, held);
}

/** What `by`, a call or a construction each element of a list is spread into, does with `each`. */
export function spreadSteps(by: Node, each: readonly Held[], parts: Parts): Steps {
  const [space = ''] = isCallExpression(by)
    ? (globalCallee(by.expression) ?? '').split('.', 1)
    : [];
  const reads =
    READING_NAMESPACES.has(space) ||
    parts.isDrizzle(by) ||
    (isCallExpression(by) && parts.calls.isReader(by.expression));
  return reads ? READ : kept(by, each);
}

/** What a template does with the value of its part `span`: text of it, unless a tag takes it. */
export function templateSteps(span: TemplateSpan, held: readonly Held[], parts: Parts): Steps {
  const tagged = span.parent.parent;
  return !isTaggedTemplateExpression(tagged) ||
    globalCallee(tagged.tag) === 'String.raw' ||
    parts.isDrizzle(tagged)
    ? READ
    : kept(tagged, held);
}
