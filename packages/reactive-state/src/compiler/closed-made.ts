import { type CallExpression, type Expression } from 'typescript/ast';

import { globalCallee, isMember, memberName } from './closed-kept-carried.ts';
import { ANSWERS, LISTS, OBJECTS, READERS, READING_NAMESPACES } from './closed-kept-lists.ts';
import { insideOf } from './uses.ts';

/**
 * What a function or a method of the language's answers that holds nothing of the application's
 * (`madeBy`), as the closed rule of what a module keeps between calls reads a constant it is given to
 * (`closed-whole.ts`): `Number(process.env.PAGE_SIZE)`, `Object.keys(LABELS)`, `TAGS.join(' | ')`. A
 * function is told by its name; a method, only where what it is called on is shown to be a primitive
 * or to hold nothing but such, as one of a like name of an application's object, `index.search('x')`,
 * may answer what the application keeps.
 */

/**
 * What a value is shown to be: a primitive; a list of primitives that a call makes there, which code
 * may change in place; or data, of which every method, and every one of what it holds, is the
 * language's: an object, a list or a container written of primitives and of such alone, a date or a
 * URL (`BARE_CLASSES`), and a list by a constant's name.
 */
export type Made = 'data' | 'list' | 'primitive';

/** The methods of a list that answer its own elements alone, in it or in a copy. */
const LISTING: ReadonlySet<string> = new Set(['filter', 'slice', 'sort', 'toSorted']);

/** The methods of text that answer what a pattern matched, the object of its groups among it. */
const MATCHED: ReadonlySet<string> = new Set(['match', 'matchAll']);

/** What the method `name` answers, called on a value shown to be `on`. */
function answerOf(name: string, on: Made): Made | undefined {
  const answer = ANSWERS.get(name);
  if (name === 'split' || (on === 'list' && LISTING.has(name))) {
    return 'list';
  }
  // An element of data may be an object; every other answer of text's is text, a number or a truth.
  const isOwn = on === 'primitive' ? answer !== undefined : on === 'list' && answer === 'element';
  return (isOwn || answer === 'none') && !MATCHED.has(name) ? 'primitive' : undefined;
}

/** What the function `global`, of the language's or of the platform's, answers of whatever it is given. */
function readBy(global: string): Made | undefined {
  if (LISTS.has(global)) {
    return 'list';
  }
  const [space = ''] = global.split('.', 1);
  const reads = READERS.has(global) && !OBJECTS.has(global);
  return reads || READING_NAMESPACES.has(space) ? 'primitive' : undefined;
}

/** What `call` answers (see above), of what `shown` says its method is called on; none of any other. */
export function madeBy(
  call: CallExpression,
  shown: (receiver: Expression) => Made | undefined,
): Made | undefined {
  const callee = insideOf(call.expression);
  const global = globalCallee(callee);
  if (global !== undefined) {
    return readBy(global);
  }
  const name = memberName(callee);
  const on = isMember(callee) ? shown(callee.expression) : undefined;
  return name === undefined || on === undefined ? undefined : answerOf(name, on);
}
