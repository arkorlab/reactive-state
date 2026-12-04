import {
  type Expression,
  isClassDeclaration,
  isClassExpression,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isSpreadElement,
  isSpreadAssignment,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';
import { ANY, entered, inElement, left, type Path, WITHIN } from './write-paths.ts';

/**
 * What an iterator's steps hold, where a write lands in one (`language-answers.ts`): of `next()` —
 * and of a generator's `throw()` and `return()`, where it goes on — a step whose `value` is an
 * element of what it is called of; and what each is handed, `return(handed)` closing the generator
 * with it, the others sending it in, which the generator may give back. The step itself is made
 * where it stands. None of a receiver the code shows has a method of that name of its own, an
 * object's literal's or a class's it makes, `new Pager()` — of a name, what a declaration gives it
 * whole and nothing assigns it after: what its method answers is the walk's of a function of the
 * application's.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/**
 * Where `path`, landing in a step, lands in its `value`: reached as the path says of it, where the
 * walk reaches the step as its own — no `await` settled it, an async iterator's among them, whose
 * steps settle what they yield (`left`); unsaid of any other (`inElement`).
 */
function valueIn(path: Path): Path {
  return path.promise === 'own' ? left(path) : inElement(path);
}

/**
 * What a step of `receiver` holds of it where `path` lands (see above): an element, as the step's
 * `value` (`valueIn`), of the receiver, which the step reads, not settles — its own.
 */
function steppedOf<Reach>(receiver: Expression, path: Path, parts: Parts<Reach>): readonly Reach[] {
  const [key] = path.keys;
  if (key === undefined) {
    return path.below ? parts(receiver, entered(ANY, WITHIN)) : [];
  }
  return key === 'value' || key === ANY ? parts(receiver, entered(ANY, valueIn(path))) : [];
}

/**
 * What the step `next(handed)`, `throw(handed)` or `return(handed)` answers holds of `handed` where
 * `path` lands (see above): of `return`, what closes the generator; of the others, what the
 * generator may give back of what it is sent — a `yield` of what its last answered, a `catch` of
 * what it caught. Of a spread, each of its elements.
 */
function closedWith<Reach>(
  handed: Expression | undefined,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const [key] = path.keys;
  if (handed === undefined) {
    return [];
  }
  const read = (at: Path): readonly Reach[] =>
    isSpreadElement(handed) ? parts(handed.expression, entered(ANY, at)) : parts(handed, at);
  if (key === undefined) {
    return path.below ? read(WITHIN) : [];
  }
  return key === 'value' || key === ANY ? read(valueIn(path)) : [];
}

/**
 * What `receiver` holds as the code shows it: itself; of a name, what a declaration gives it whole
 * and nothing assigns it after; none of another name.
 */
function heldBy(receiver: Expression): Expression | undefined {
  const at = unwrapped(receiver);
  if (!isIdentifier(at)) {
    return at;
  }
  const declared = declaringOf(at)?.variable;
  const whole =
    declared !== undefined &&
    isVariableDeclaration(declared) &&
    isIdentifier(declared.name) &&
    assignedTo(declared, at).length === 0;
  return whole && declared.initializer !== undefined ? unwrapped(declared.initializer) : undefined;
}

/**
 * Whether the code shows `receiver` has a member `name` of its own (see above): an object's
 * literal's, a class's it is made of — not a static one, the class's own, which no instance has.
 */
function ownsMember(receiver: Expression, name: string): boolean {
  const at = heldBy(receiver);
  if (at !== undefined && isObjectLiteralExpression(at)) {
    return at.properties.some(
      (each) => !isSpreadAssignment(each) && memberName(each.name) === name,
    );
  }
  const made = at !== undefined && isNewExpression(at) ? unwrapped(at.expression) : undefined;
  const maker = made !== undefined && isIdentifier(made) ? declaringOf(made)?.own : undefined;
  return (
    maker !== undefined &&
    (isClassDeclaration(maker) || isClassExpression(maker)) &&
    maker.members.some((each) => {
      return (
        isMethodDeclaration(each) &&
        each.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) !== true &&
        memberName(each.name) === name
      );
    })
  );
}

/**
 * What `call` of a step's method `name` — `next`, `throw`, `return` — answers of `receiver` where
 * `path` lands in it (see above).
 */
export function stepAnswer<Reach>(
  {
    given,
    name,
    receiver,
  }: {
    readonly given: readonly Expression[];
    readonly name: string;
    readonly receiver: Expression;
  },
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  if (ownsMember(receiver, name)) {
    return [];
  }
  return [...steppedOf(receiver, path, parts), ...closedWith(given[0], path, parts)];
}
