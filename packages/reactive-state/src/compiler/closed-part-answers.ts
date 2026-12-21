import { type CallExpression, isCallExpression, isExpression, type Node } from 'typescript/ast';

import { exportCalled } from './closed-imported.ts';
import {
  globalCallee,
  isMember,
  isWrittenFunction,
  LIST_FROM,
  memberName,
} from './closed-kept-carried.ts';
import { ANSWERS, HOOKS, ITERATING, LOADERS } from './closed-kept-lists.ts';
import { ANY, type Held, placed } from './closed-part-places.ts';
import { goes, kept, names, parameterSteps, READ, type Steps } from './closed-part-steps.ts';
import { type Parts } from './closed-parts.ts';
import { answeringName } from './closed-segments.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * What becomes of what a function answers that holds a part of a constant, as the closed rule of
 * what a module keeps between calls follows it (`closed-part-uses.ts`): of a function written in
 * place, what the call it is handed to makes of its answer — a list's method, `ITEMS.map((each) =>
 * each)`, a promise's, `Array.from`, a hook of React's — or the value of the call itself, where it is
 * called there; of one that loads a component, nothing; and of a segment's that Next.js calls
 * (`answeringName`), what the code that reads its name does with it. What any other function
 * answers, who calls it may write.
 */

/** A function written in place, handed to a call at `place`, whose answer holds `held`. */
interface Answered {
  readonly call: CallExpression;
  readonly fn: Node;
  readonly held: readonly Held[];
  readonly place: number;
}

/** What the list's method `name` does with what the function it is handed answers. */
function listedSteps({ call, fn, held }: Answered, name: string, parts: Parts): Steps {
  switch (ANSWERS.get(name)) {
    case 'flattened': {
      return goes(call, parts.flattened(held));
    }
    case 'mapped': {
      return goes(call, placed(ANY.index, held));
    }
    case 'reduced': {
      const again = isWrittenFunction(fn) ? parameterSteps(fn, 0, held) : READ;
      return [...again, ...goes(call, held)];
    }
    // It asks of each element, or compares two: what it is answered is a truth, or a number.
    case 'copy':
    case 'element':
    case 'none':
    case 'same':
    case 'unnested':
    case undefined: {
      return READ;
    }
  }
}

/** What the hook `name` of React's does with what the function it is handed answers; none of another. */
function hookedSteps({ call, held, place }: Answered, name: string): Steps | undefined {
  const { answers = [], at } = HOOKS.get(name) ?? {};
  if (!answers.includes(place)) {
    return undefined;
  }
  return goes(call, at === undefined ? held : placed(at, held));
}

/** What `call` makes of what the function it is handed answers; none of a call the rule does not know. */
function answeredSteps(answered: Answered, parts: Parts): Steps | undefined {
  const { call, held, place } = answered;
  const callee = insideOf(call.expression);
  const name = isMember(callee) ? memberName(callee) : undefined;
  // A method what it is called of may hold of its own, as the code shows it or as it is made, is none
  // of the language's: `getApi().map(() => DATA)` of `{ map(read) { read().push('x'); } }`.
  const isOwn = (): boolean =>
    name !== undefined && isMember(callee) && parts.ownsHandedMethod(callee.expression, name);
  if (name !== undefined && place === 0 && ITERATING.has(name)) {
    return isOwn() ? undefined : listedSteps(answered, name, parts);
  }
  if ((name === 'then' && place < 2) || (name === 'catch' && place === 0)) {
    return isOwn() ? undefined : goes(call, held);
  }
  if (place === 1 && globalCallee(callee) === LIST_FROM) {
    return goes(call, placed(ANY.index, held));
  }
  const exported = exportCalled(callee);
  if (exported !== undefined && LOADERS.get(exported.from) === exported.name) {
    return READ;
  }
  return exported?.from === 'react' ? hookedSteps(answered, exported.name) : undefined;
}

/** What becomes of what `fn` answers at `node`, which holds `held` (see above). */
export function answerSteps(fn: Node, node: Node, held: readonly Held[], parts: Parts): Steps {
  const { at, parent } = useOf(fn);
  if (isCallExpression(parent) && isExpression(at)) {
    if (parent.expression === at) {
      return goes(parent, held);
    }
    const place = parent.arguments.indexOf(at);
    const steps = answeredSteps({ call: parent, fn, held, place }, parts);
    if (steps !== undefined) {
      return steps;
    }
  }
  const name = answeringName(fn);
  return name === undefined ? kept(node, held) : names(name, held);
}
