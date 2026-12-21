import { type CallExpression, isObjectLiteralExpression, isSourceFile } from 'typescript/ast';

import { ANSWERS, CHANGING, ITERATING, OBJECT_METHODS } from './closed-kept-lists.ts';
import {
  ANY,
  type Held,
  holdsPlace,
  isIndex,
  isItself,
  isWrittenList,
  placed,
} from './closed-part-places.ts';
import { goes, handedTo, kept, READ, type Steps, written } from './closed-part-steps.ts';
import { type Parts } from './closed-parts.ts';

/**
 * What a call of a method, `PLANS.find(…)`, does with what its receiver holds of a constant, as the
 * closed rule of what a module keeps between calls follows it (`closed-part-uses.ts`). The method's
 * name alone tells the language's: what it answers (`ANSWERS`), what it hands the function it is
 * given (`ITERATING`), and whether it changes its receiver, which writes a constant where the
 * receiver is one, and nothing where it is a value made anew.
 *
 * A function the code itself puts in an object, or exports, is no method of the language's, whatever
 * its name. One that an object of a constant is written with says no `this` (`closed-whole.ts`): a
 * call of it does with the object what its own code does, which is read where it stands. One that a
 * module exports is called of no object. But an object its module writes into as it loads may have
 * been given a function that says `this`, by any name: but for a method every object has
 * (`OBJECT_METHODS`), a call of one keeps the object, as does that of any other method.
 */

/** A call of a method, by its name, where the code writes it, of what holds `held`. */
interface MethodCall {
  readonly call: CallExpression;
  readonly held: readonly Held[];
  readonly name: string | undefined;
}

/** Whether a call of the method `name` of `held` calls a function the module wrote, of no `this`. */
function callsOwn(held: Held, name: string | undefined, parts: Parts): boolean {
  const { part } = held;
  if (typeof part === 'string' || !isItself(held)) {
    return false;
  }
  return (
    isSourceFile(part) ||
    (isObjectLiteralExpression(part) &&
      (name === undefined || holdsPlace(part, name)) &&
      !parts.isFilled(part))
  );
}

/** What each pair of `entries()` of `held` holds: of a list, its element at `1`; of any other, at either. */
function pairsOf(held: readonly Held[], parts: Parts): readonly Held[] {
  return held.flatMap((one) => {
    const each = parts.read([one], ANY.index);
    return isWrittenList(one) ? placed('1', each) : [...each, ...placed(ANY.index, each)];
  });
}

/** What a copy `name` makes of `held` holds of it: its elements, its keys, its values, or its pairs. */
function copiedBy(name: string, held: readonly Held[], parts: Parts): readonly Held[] {
  if (name === 'entries') {
    return pairsOf(held, parts);
  }
  const each = parts.read(held, ANY.index);
  return name === 'keys' || name === 'values' ? [...each, ...parts.read(each, ANY.index)] : each;
}

/** What a call of the method `name` of `held` answers of it, but for what a function it is handed does. */
function answerOf(name: string, held: readonly Held[], parts: Parts): readonly Held[] {
  const each = parts.read(held, ANY.index);
  // A `Map` is read as the list of its pairs: what these hold are its keys and its values.
  const within = parts.read(each, ANY.index);
  switch (ANSWERS.get(name)) {
    case 'copy': {
      return placed(ANY.index, copiedBy(name, held, parts));
    }
    case 'element': {
      return name === 'get' ? within : each;
    }
    case 'same': {
      return held;
    }
    case 'unnested': {
      return parts.flattened(each);
    }
    // Nothing; or what the function it is handed answers, which is followed from there.
    case 'flattened':
    case 'mapped':
    case 'none':
    case 'reduced':
    case undefined: {
      return [];
    }
  }
}

/** What a call of the method `name` of `held` hands the function it is given, if it hands it any. */
function callbackSteps({ call, held, name = '' }: MethodCall, parts: Parts): Steps {
  const handing = ITERATING.get(name);
  const [callback, start] = call.arguments;
  if (handing === undefined || callback === undefined) {
    return READ;
  }
  const each = parts.read(held, ANY.index);
  // `forEach` hands the key and the value of a `Map`'s pair apart.
  const handed = name === 'forEach' ? [...each, ...parts.read(each, ANY.index)] : each;
  const starts = handing.accumulates === true && start === undefined;
  return [
    ...handing.elements.flatMap((place) => handedTo(callback, place, handed, call)),
    ...(handing.list === undefined ? READ : handedTo(callback, handing.list, held, call)),
    ...(starts ? [...handedTo(callback, 0, each, call), ...goes(call, each)] : READ),
  ];
}

/** What a call of a method of a promise that holds `held` does with what it settles to. */
function settledSteps({ call, held, name }: MethodCall): Steps {
  const [callback] = call.arguments;
  return name === 'then' && callback !== undefined
    ? handedTo(callback, 0, held, call)
    : goes(call, held);
}

/** Whether the rule knows what the method `name` does with what it is called on, which holds `held`. */
function isKnown({ call, held, name }: MethodCall, parts: Parts): boolean {
  if (name === undefined || !ANSWERS.has(name)) {
    return false;
  }
  // `flat` opens as many levels as it is told.
  const opensOne = name !== 'flat' || call.arguments.length === 0;
  return (
    opensOne &&
    held.every(({ at, part }) => {
      const [place] = at;
      if (place === undefined) {
        const isObject = typeof part !== 'string' && isObjectLiteralExpression(part);
        return !isObject || OBJECT_METHODS.has(name) || !parts.isFilled(part);
      }
      // An object made anew may hold a function of the name, which says `this`; and of a list whose
      // elements are told apart, as of a pair, a method that changes it moves them.
      return CHANGING.has(name) ? place === ANY.index : isIndex(place);
    })
  );
}

/** What a call of a method does with what it is called on holds (see above). */
export function methodSteps(method: MethodCall, parts: Parts): Steps {
  const { call, name } = method;
  if (name === 'then' || name === 'catch' || name === 'finally') {
    return settledSteps(method);
  }
  const own = method.held.filter((each) => callsOwn(each, name, parts));
  // Of `valueOf`, an object the code spreads another into, or gives a computed key, may answer either.
  const isAny = OBJECT_METHODS.has(name ?? '');
  const held = method.held.filter((each) => isAny || !own.includes(each));
  // A function holds nothing, but of one a module exports for Next.js to call, what it answers.
  const answered = name === undefined ? READ : kept(call, parts.read(own, name));
  if (name === undefined || !isKnown({ call, held, name }, parts)) {
    return [...answered, ...kept(call, held)];
  }
  return [
    ...answered,
    ...(CHANGING.has(name) ? written(call, held) : READ),
    ...callbackSteps({ call, held, name }, parts),
    ...goes(call, answerOf(name, held, parts)),
  ];
}
