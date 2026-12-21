import {
  type ArrowFunction,
  type BindingName,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  isArrowFunction,
  isFunctionDeclaration,
  isIdentifier,
  isVariableDeclaration,
  type Node,
} from 'typescript/ast';

import { globalCallee, isWrittenFunction } from './closed-kept-carried.ts';
import { READERS } from './closed-kept-lists.ts';
import { declarationOf } from './closed-kept-names.ts';
import { ANY, type Held, isItself, placed } from './closed-part-places.ts';
import { constantOf } from './declared-names.ts';
import { readsBinding } from './scope.ts';
import { insideOf } from './uses.ts';

/**
 * Where a use takes what a value holds of a constant (`closed-parts.ts`), a step at a time, as the
 * closed rule of what a module keeps between calls follows it (`closed-part-uses.ts`): on to what
 * another expression answers (`goes`), to a name (`names`), or past what the rule reads, which keeps
 * the constant (`kept`). A use that only reads takes it nowhere (`READ`).
 */
export type Step =
  | {
      /** The node that keeps what it uses: what is said to keep the constant stands there. */
      readonly by: Node;
      readonly held: readonly Held[];
      /** Whether it writes into it in place, and hands it on to nothing. */
      readonly written: boolean;
    }
  | { readonly held: readonly Held[]; readonly name: BindingName }
  | { readonly held: readonly Held[]; readonly on: Node };

/** Where a use takes it: a value may go to more than one place. */
export type Steps = readonly Step[];

/** A function written in place, or one the file declares. */
type Callee = ArrowFunction | FunctionDeclaration | FunctionExpression;

/** Nowhere: of a use that only reads. */
export const READ: Steps = [];

/** What `on` answers holds `held`. */
export function goes(on: Node, held: readonly Held[]): Steps {
  return held.length === 0 ? READ : [{ held, on }];
}

/** `name`, or each name of the pattern it is, is given what holds `held`. */
export function names(name: BindingName | undefined, held: readonly Held[]): Steps {
  return name === undefined || held.length === 0 ? READ : [{ held, name }];
}

/** `by` hands what holds `held` on to code the rule does not read, which may write into it later. */
export function kept(by: Node, held: readonly Held[]): Steps {
  return held.length === 0 ? READ : [{ by, held, written: false }];
}

/** `by` writes into what holds `held`: into a constant, but where it is a value made anew. */
export function written(by: Node, held: readonly Held[]): Steps {
  const parts = held.filter((each) => isItself(each));
  return parts.length === 0 ? READ : [{ by, held: parts, written: true }];
}

/** What `target`, where an assignment or a loop, `by`, gives a value that holds `held`, does with it. */
export function given(target: Node, by: Node, held: readonly Held[]): Steps {
  const name = insideOf(target as Expression);
  // A member of another value, and a pattern, take it where the rule does not follow.
  return isIdentifier(name) ? names(name, held) : kept(by, held);
}

/** The function `value` is: written in place, or one the file declares by that name. */
function functionGiven(value: Expression): Callee | undefined {
  const fn = insideOf(value);
  if (!isIdentifier(fn)) {
    return isWrittenFunction(fn) ? fn : undefined;
  }
  const declaring = declarationOf(fn)?.declared.parent;
  if (declaring !== undefined && isFunctionDeclaration(declaring)) {
    return declaring.body === undefined ? undefined : declaring;
  }
  const constant =
    declaring !== undefined && isVariableDeclaration(declaring) && constantOf(declaring)
      ? declaring.initializer
      : undefined;
  const held = constant === undefined ? undefined : insideOf(constant);
  return held !== undefined && isWrittenFunction(held) ? held : undefined;
}

/** Whether `node`, of a function, reads the arguments it is called with whole. */
function saysArguments(node: Node): boolean {
  let says = isIdentifier(node) && node.text === 'arguments' && readsBinding(node);
  node.forEachChild((child) => {
    says ||= saysArguments(child);
  });
  return says;
}

/** What `fn`, called with what holds `held` at `place`, does with it: its parameter there takes it. */
export function parameterSteps(fn: Callee, place: number, held: readonly Held[]): Steps {
  // TypeScript writes what a function's `this` is first, which no argument fills.
  const parameters = fn.parameters.filter(
    ({ name }) => !(isIdentifier(name) && name.text === 'this'),
  );
  const last = parameters.at(-1);
  return last?.dotDotDotToken !== undefined && place >= parameters.length - 1
    ? names(last.name, placed(ANY.index, held))
    : names(parameters[place]?.name, held);
}

/**
 * What `by` does that hands what holds `held` to the function `value`, as its argument at `place`:
 * the uses of its parameter are read, of one the file writes; none of one that only reads
 * (`READERS`), `filter(Boolean)`.
 */
export function handedTo(value: Expression, place: number, held: readonly Held[], by: Node): Steps {
  if (held.length === 0 || READERS.has(globalCallee(value) ?? '')) {
    return READ;
  }
  const fn = functionGiven(value);
  return fn === undefined || (!isArrowFunction(fn) && saysArguments(fn))
    ? kept(by, held)
    : parameterSteps(fn, place, held);
}
