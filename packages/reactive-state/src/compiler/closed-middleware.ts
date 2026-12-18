import {
  type BindingName,
  type BindingPattern,
  type Expression,
  type Identifier,
  isAccessExpression,
  isArrowFunction,
  isBindingElement,
  isBlock,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isVariableStatement,
  type Node,
  type VariableDeclaration,
} from 'typescript/ast';

import { firstLine, lineOf, literalName } from './bounded.ts';
import { mayBeMade, primitivesOf, readOffMade, readsMember } from './closed-middleware-reads.ts';
import type { ParamsConstant } from './middleware-alike.ts';
import type { Readings, WrittenConstant } from './readings.ts';
import { bindingIdentifiers, freeReads } from './scope.ts';
import { useOf } from './uses.ts';

/**
 * What both parts of a route middleware bind that the code may write, by a closed rule of the
 * middleware's own syntax (`Readings.middleware`): each part holds an object or a list of its own,
 * so the two bind none but one of primitives alone, the context and its `params`, each read a
 * member at a time (`readsMember`, `closed-middleware-reads.ts`); and each refusal says what the
 * rule found, and what to write instead, in its own words.
 *
 * - A constant both read holds no object and no list, but one of primitives alone, as the literal
 *   writes it, read a member at a time, as `params` is: its
 *   initializer may answer none of more than primitives it makes — as it is, as an arm of it, or read
 *   off another, `{ … }.key` — nor may its pattern make one, of a default or of a rest, though a
 *   pattern may take apart one of primitives where it is written, `const [first] = [params.id]`; and
 *   of a list, a member may be called that is a method of the language's that changes nothing and
 *   answers an element of it or none of it, handed no function but an arrow that reaches no list
 *   (`readsMember`). Nor may a default of the context's pattern, of those the split asks about
 *   (`checkContextDefaults`); and a name a rest of it binds, a list each part makes, `tail` of
 *   `{ params: { slug: [first, ...tail] } }`, is none of primitives where a literal holds it, and is
 *   read as a list of primitives is. One that a call or `new` makes the split refuses itself, as each
 *   part would compute it (`checkComputedOnce`).
 * - `params` is read for a member that is neither written nor called, `params.key`, `params['key']`
 *   or one by a key the code computes, or taken apart by a pattern of no rest,
 *   `const { key } = params` — past an `await` too, `const { key } = await params`; and the context
 *   bound whole, for its `request`, or for its `params` read so. Any other read — handed to a call,
 *   named again, spread, looped over — may write it.
 *
 * What the code does with a param's value is not read: it is text, which nothing writes into, as no
 * route of a catch-all, whose param is a list, is under a route middleware (`plain-routes.ts`).
 */

/** What follows of a value each part holds one of its own of, as a refusal says it. */
const UNSEEN = 'so what one writes into it the other does not see';

/** What a refusal of a list read otherwise than a member at a time says to do. */
const LIST_READ =
  "Read it a member at a time — its length, an element, or a method of the language's that answers an element of it or none, `includes(…)`, `at(…)`, `some((each, index) => …)`, given no function but an arrow of the element and its index written there — or keep it in the part that reads it.";

/** What a refusal of an object read otherwise than a member at a time says to do. */
const OBJECT_READ =
  'Read it a member at a time, declare a constant of each primitive it holds, or keep it in the part that reads it.';

/**
 * The line of the source that holds `node`, as a refusal quotes where it is read: the read's own, of
 * a statement written over several lines too, its trailing `;` or `,` left out.
 */
function quoted(node: Node): string {
  const line = lineOf(node);
  return line.endsWith(';') || line.endsWith(',') ? line.slice(0, -1) : line;
}

/** Each of `names`, as a refusal lists them. */
function listed(names: readonly Identifier[]): string {
  return names.map((each) => `\`${each.text}\``).join(', ');
}

/** The pattern, or the name, the middleware whose body holds `statement` gives its context. */
function contextOf(statement: Node): BindingName | undefined {
  const fn = statement.parent.parent;
  if (!isFunctionDeclaration(fn) && !isArrowFunction(fn) && !isFunctionExpression(fn)) {
    return undefined;
  }
  const [context] = fn.parameters;
  return context?.name;
}

/** Adds to `rests` each name a rest of `pattern` binds, and to `pending` each pattern within it. */
function addRests(pattern: BindingPattern, pending: BindingName[], rests: Set<string>): void {
  for (const element of pattern.elements) {
    const bound = isOmittedExpression(element) ? undefined : element.name;
    if (bound !== undefined && element.dotDotDotToken === undefined) {
      pending.push(bound);
    } else if (bound !== undefined) {
      for (const each of bindingIdentifiers(bound)) {
        rests.add(each.text);
      }
    }
  }
}

/**
 * The names a rest of the context's pattern binds, at any depth, of the middleware whose body holds
 * `statement` — `tail` of `{ params: { slug: [first, ...tail] } }`: a list, or an object, each part
 * makes anew.
 */
function restsOf(statement: Node): ReadonlySet<string> {
  const rests = new Set<string>();
  const context = contextOf(statement);
  const pending: BindingName[] = context === undefined ? [] : [context];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (!isIdentifier(name)) {
      addRests(name, pending, rests);
    }
  }
  return rests;
}

/** The names `pattern` binds that may hold an object or a list it makes, of a default or of a rest. */
function namesMaking(pattern: BindingPattern, rests: ReadonlySet<string>): readonly Identifier[] {
  return pattern.elements.flatMap((each) => {
    const bound = isOmittedExpression(each) ? undefined : each.name;
    if (bound === undefined) {
      return [];
    }
    const made = each.initializer !== undefined && mayBeMade(each.initializer, rests);
    if (made || each.dotDotDotToken !== undefined) {
      return [...bindingIdentifiers(bound)];
    }
    return isIdentifier(bound) ? [] : namesMaking(bound, rests);
  });
}

/** Whether `name`, given `value`, or a name its pattern binds, may hold an object or a list. */
function mayHold(name: BindingName, value: Expression | undefined, rests: ReadonlySet<string>) {
  const made = value !== undefined && mayBeMade(value, rests);
  return made || (!isIdentifier(name) && namesMaking(name, rests).length > 0);
}

/** The first read of `name`, which `statement` declares, that is none of a member at a time. */
function readWhole(name: Identifier, statement: Node, list: boolean): Node | undefined {
  const { parent } = statement;
  if (!isBlock(parent)) {
    return name;
  }
  const { text } = name;
  for (const each of parent.statements) {
    const read = freeReads(each).find((found) => found.text === text && !readsMember(found, list));
    if (read !== undefined) {
      return read;
    }
  }
  return undefined;
}

/** Why a constant both parts read that may hold more than primitives, `names` of it, is refused. */
function holdingWhy(names: readonly Identifier[]): string {
  return `A constant both the guard and the host read (${listed(names)}) may hold an object or a list of more than primitives, or one its pattern makes: each part holds a copy of its own, ${UNSEEN}. Declare a constant of each primitive it holds, or keep it in the part that reads it.`;
}

/** Why a constant both parts read, `names`, read off an object or a list written there, `off`, is refused. */
function readOffWhy(names: readonly Identifier[], off: Node): string {
  return `A constant both the guard and the host read (${listed(names)}) is read off an object or a list written where it is read (\`${firstLine(off)}\`): each part makes one of its own, ${UNSEEN}. Declare the object or the list as a constant of its own, \`const LABELS = { … }\`, and read that a member at a time, \`LABELS[key]\`.`;
}

/**
 * Why `declaration`, of `statement`, which both parts read, is refused, in the rule's words: of the
 * names it binds that may hold an object or a list of more than primitives, or one its pattern makes;
 * of a value read off one written there; or of one read otherwise than a member at a time — an
 * object, or a list, of what to read it by. None of none.
 */
function heldWhy(declaration: VariableDeclaration, statement: Node): string | undefined {
  const rests = restsOf(statement);
  const { initializer, name } = declaration;
  if (!mayHold(name, initializer, rests)) {
    return undefined;
  }
  const making = isIdentifier(name) ? [] : namesMaking(name, rests);
  const off = initializer === undefined ? undefined : readOffMade(initializer, rests);
  const primitives = initializer === undefined ? undefined : primitivesOf(initializer, rests);
  if (making.length > 0 || (off === undefined && primitives === undefined)) {
    return holdingWhy(making.length > 0 ? making : bindingIdentifiers(name));
  }
  if (off !== undefined) {
    return readOffWhy(bindingIdentifiers(name), off);
  }
  // A pattern that takes apart one of primitives where it is written binds primitives alone.
  const list = primitives === 'list';
  const read = isIdentifier(name) ? readWhole(name, statement, list) : undefined;
  if (read === undefined) {
    return undefined;
  }
  const holds = list ? 'a list' : 'an object or a list';
  const change = list ? LIST_READ : OBJECT_READ;
  return `A constant both the guard and the host read (\`${name.getText()}\`) holds ${holds}, read otherwise than a member at a time (\`${quoted(read)}\`): each part holds a copy of its own, ${UNSEEN}. ${change}`;
}

/** The first of `constants` both parts read that may hold an object or a list, and why. */
function closedWrittenConstant<T extends ParamsConstant>(
  constants: readonly T[],
  readByBoth: (constant: T) => boolean,
): WrittenConstant<T> | undefined {
  for (const constant of constants) {
    const { statement } = constant;
    if (readByBoth(constant) && isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const why = heldWhy(declaration, statement);
        if (why !== undefined) {
          return { constant, why };
        }
      }
    }
  }
  return undefined;
}

/** The reads of `name`, which the parameter of the context declares, within the middleware. */
function readsOf(name: Identifier): readonly Identifier[] {
  let parameter: Node = name;
  while (!isParameterDeclaration(parameter)) {
    parameter = parameter.parent;
  }
  const reads: Identifier[] = [];
  parameter.parent.forEachChild((child) => {
    reads.push(...freeReads(child).filter((read) => read.text === name.text));
  });
  return reads;
}

/** Whether `read`, of the context bound whole, is of its `request`, or of a param (`readsMember`). */
function readsContext(read: Node): boolean {
  const { at, parent } = useOf(read);
  if (!isAccessExpression(parent) || parent.expression !== at) {
    return false;
  }
  const member = isPropertyAccessExpression(parent) ? parent.name.text : literalName(parent);
  return member === 'request' || readsMember(parent);
}

/**
 * Why the code may write what `name`, of the context, holds, in the rule's words: of the context
 * bound whole, and of its `params`, where a read of it is of no form above; of a name a rest of the
 * context's pattern binds, a list each part makes, where it is read otherwise than a list of
 * primitives is; and of a name deeper in the context's pattern always, as it holds what a default
 * there may make. None where it may not.
 */
function closedWrittenOf(name: Identifier): string | undefined {
  const { parent, text } = name;
  if (isParameterDeclaration(parent)) {
    const read = readsOf(name).find((each) => !readsContext(each));
    return read === undefined
      ? undefined
      : `\`${text}\`, the context both the guard and the host are handed, is read otherwise than for its \`request\` or a member of its \`params\` (\`${quoted(read)}\`): each part is handed one of its own, ${UNSEEN}. Read its \`params\` a member at a time, and its \`request\` where the host runs alone.`;
  }
  if (isBindingElement(parent) && parent.dotDotDotToken !== undefined) {
    // A rest of text is a list each part makes anew: read as a list of primitives is.
    const read = readsOf(name).find((each) => !readsMember(each, true));
    return read === undefined
      ? undefined
      : `\`${text}\`, which both the guard and the host bind of a rest of the context's pattern, a list each makes, is read otherwise than a member at a time (\`${quoted(read)}\`): each part binds one of its own, ${UNSEEN}. ${LIST_READ}`;
  }
  if (!isParameterDeclaration(parent.parent.parent)) {
    return `\`${text}\`, which both the guard and the host bind of the context's pattern, may hold an object or a list a default there makes: each part binds one of its own, ${UNSEEN}. Read it on one side alone, or give the default text alone.`;
  }
  const read = readsOf(name).find((each) => !readsMember(each));
  return read === undefined
    ? undefined
    : `\`${text}\`, an object the context hands both the guard and the host, is read otherwise than a member at a time (\`${quoted(read)}\`): each part is handed one of its own, ${UNSEEN}. Read it a member at a time, \`${text}.key\` or \`const { key } = ${text}\`, or on one side alone.`;
}

/**
 * What both parts of a route middleware bind that the code may write, as the rule answers it, each
 * refusal in its words: what a compile answers by (`answering-readings.ts`).
 */
export const closedMiddleware: Readings['middleware'] = {
  writtenConstant: closedWrittenConstant,
  writtenOf: closedWrittenOf,
};
