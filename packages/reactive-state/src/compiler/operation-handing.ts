import {
  type ArrowFunction,
  type AsExpression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isConditionalExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxExpression,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTypeAssertion,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  type NonNullExpression,
  type ParenthesizedExpression,
  type SatisfiesExpression,
  type SourceFile,
  SyntaxKind,
  type TypeAssertion,
} from 'typescript/ast';

import { namesHook } from './browser-only.ts';
import { declaringOf } from './read-declarations.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { isConstant } from './statements.ts';

/**
 * What a module hands on without running it, as the calls it may make of the `'use server'` modules
 * it imports are read (`closed-operations.ts`): a read of an operation that stands in a JSX
 * attribute's expression, as it is or bound, or that React's `useActionState` is handed as its
 * action (`handedOn`); and a function of the module's own that opens with the `'use server'`
 * directive — a Server Function of its own, which a person's action runs, and no render — where the
 * function itself is only handed on so (`handedAlone`).
 */

/** The logical operators, whose answer is one of their operands as it is. */
const LOGICAL: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** React's hook that is handed an action first, which it calls when a form's action runs. */
const ACTIONS: ReadonlySet<string> = new Set(['useActionState']);

/** The directive a Server Function of a module's own opens with. */
const USE_SERVER = 'use server';

/** What wraps a value without running it: parentheses, a cast, a `!`. */
type Wrapper =
  | AsExpression
  | NonNullExpression
  | ParenthesizedExpression
  | SatisfiesExpression
  | TypeAssertion;

/** Whether `node` wraps what it holds without running it: parentheses, a cast, a `!`. */
export function isWrapper(node: Node): node is Wrapper {
  return (
    isParenthesizedExpression(node) ||
    isAsExpression(node) ||
    isSatisfiesExpression(node) ||
    isNonNullExpression(node) ||
    isTypeAssertion(node)
  );
}

/** `node` past what wraps it (`isWrapper`): `track` of `(track as Action)!`. */
export function uncast(node: Node): Node {
  let each = node;
  while (isWrapper(each)) {
    each = each.expression;
  }
  return each;
}

/** The call of `at`'s own `bind`, where `parent` reads it: `track.bind(null, id)`. */
function ownBind(at: Node, parent: Node): Node | undefined {
  return isPropertyAccessExpression(parent) &&
    parent.expression === at &&
    parent.name.text === 'bind' &&
    isCallExpression(parent.parent) &&
    parent.parent.expression === parent
    ? parent.parent
    : undefined;
}

/** The object `parent` writes `at` into as an entry's value, where it does: `{ save: track }`. */
function objectAround(at: Node, parent: Node): Node | undefined {
  const entry =
    (isPropertyAssignment(parent) && parent.initializer === at) ||
    isShorthandPropertyAssignment(parent);
  return entry && isObjectLiteralExpression(parent.parent) ? parent.parent : undefined;
}

/**
 * What holds `at` as the value it is, one step out: a wrapper, its own `bind`'s call, either answer
 * of a condition, an operand of a logical operator, an array or an object written there.
 */
function holderOf(at: Node): Node | undefined {
  const { parent } = at;
  if (isWrapper(parent) || isArrayLiteralExpression(parent)) {
    return parent;
  }
  if (isConditionalExpression(parent)) {
    return parent.condition === at ? undefined : parent;
  }
  if (isBinaryExpression(parent)) {
    return LOGICAL.has(parent.operatorToken.kind) ? parent : undefined;
  }
  return ownBind(at, parent) ?? objectAround(at, parent);
}

/**
 * Whether `node` is what React's own `useActionState` is handed as its action, its first argument:
 * the hook keeps it for the action it answers, and calls it when a form's action runs, never as
 * the component renders. None of a function of that name of the module's own, or another module's.
 */
function isActionOf(node: Node): boolean {
  const { parent } = node;
  const [first] = isCallExpression(parent) ? parent.arguments : [];
  return (
    isCallExpression(parent) &&
    first !== undefined &&
    first === node &&
    namesHook(parent.expression, ACTIONS)
  );
}

/**
 * Whether `reference`, a read of an operation — or a function written where it stands — is handed
 * on there: only what holds it as the value it is (`holderOf`) leads from it to a JSX attribute's
 * expression, or to the action `useActionState` is handed (`isActionOf`) — outside any other call
 * but its own `bind`, and outside any function written there.
 */
export function handedOn(reference: Node): boolean {
  let at = reference;
  for (let holder = holderOf(at); holder !== undefined; holder = holderOf(at)) {
    at = holder;
  }
  return (isJsxExpression(at.parent) && isJsxAttribute(at.parent.parent)) || isActionOf(at);
}

/** A function whose body may open with a directive: one written with a body of statements. */
type Directed = ArrowFunction | FunctionDeclaration | FunctionExpression;

/** Whether `node` is a function whose body opens with a directive `isNamed` takes the text of. */
export function opensWith(node: Node, isNamed: (directive: string) => boolean): node is Directed {
  if (!isArrowFunction(node) && !isFunctionExpression(node) && !isFunctionDeclaration(node)) {
    return false;
  }
  const { body } = node;
  if (body === undefined || !isBlock(body)) {
    return false;
  }
  for (const statement of body.statements) {
    if (!isExpressionStatement(statement) || !isStringLiteral(statement.expression)) {
      return false;
    }
    if (isNamed(statement.expression.text)) {
      return true;
    }
  }
  return false;
}

/** Whether `node` is a function whose body opens with the `'use server'` directive. */
function opensWithUseServer(node: Node): node is Directed {
  return opensWith(node, (directive) => directive === USE_SERVER);
}

/** Each file's reads of a value by name, and the names its declarations give, read once. */
const NAMED = new WeakMap<SourceFile, ReadonlyMap<string, readonly Identifier[]>>();

/**
 * Every identifier of `sourceFile` that names a binding outside its types, by its text: the reads
 * of each name, and the names its declarations give, in one walk of the file.
 */
function namedIn(sourceFile: SourceFile): ReadonlyMap<string, readonly Identifier[]> {
  let named = NAMED.get(sourceFile);
  if (named === undefined) {
    const found = new Map<string, Identifier[]>();
    const visit = (node: Node): void => {
      if (isTypeOnly(node)) {
        return;
      }
      if (isIdentifier(node) && readsBinding(node)) {
        const { text } = node;
        const known = found.get(text);
        if (known === undefined) {
          found.set(text, [node]);
        } else {
          known.push(node);
        }
      }
      node.forEachChild(visit);
    };
    sourceFile.forEachChild(visit);
    named = found;
    NAMED.set(sourceFile, named);
  }
  return named;
}

/** Whether a modifier of `node` exports it: `export`, `export default`. */
function exportsItself(node: Node & { readonly modifiers?: readonly Node[] | undefined }): boolean {
  return node.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true;
}

/**
 * The one name that holds `fn`, where nothing exports it by a modifier: a function declaration's
 * own, or that of the `const` it is written into, past what wraps it — with the declaration a read
 * of the name is declared by (`declaringOf`). None of a `let` or a `var`, which may be given
 * another value, nor of a pattern.
 */
function heldBy(fn: Directed): { readonly name: Identifier; readonly by: Node } | undefined {
  if (isFunctionDeclaration(fn)) {
    return fn.name === undefined || exportsItself(fn) ? undefined : { by: fn, name: fn.name };
  }
  let at: Node = fn;
  while (isWrapper(at.parent)) {
    at = at.parent;
  }
  const declaration = at.parent;
  // What stands in a declaration of a variable past what wraps it is what the variable is given.
  if (
    !isVariableDeclaration(declaration) ||
    !isIdentifier(declaration.name) ||
    !isVariableDeclarationList(declaration.parent)
  ) {
    return undefined;
  }
  const statement = declaration.parent.parent;
  return isVariableStatement(statement) && isConstant(statement) && !exportsItself(statement)
    ? { by: declaration, name: declaration.name }
    : undefined;
}

/**
 * Whether `node` is a function that opens with the `'use server'` directive and is only handed on:
 * written where it is handed on (`handedOn`), or held by one name (`heldBy`) that nothing reads but
 * to hand it on. No render runs its body then: it is a Server Function of its own, which a person's
 * action calls. Where a read of the name is anything else — a call, an object that holds it, an
 * export — its body is read as any code is: in doubt, a call.
 */
export function handedAlone(node: Node): boolean {
  if (!opensWithUseServer(node)) {
    return false;
  }
  if (!isFunctionDeclaration(node) && handedOn(node)) {
    return true;
  }
  const held = heldBy(node);
  if (held === undefined) {
    return false;
  }
  const reads = namedIn(node.getSourceFile()).get(held.name.text) ?? [];
  return reads.every((read) => {
    const declaring = declaringOf(read);
    // The name where it is declared, and a read of another declaration of the name, are no reads.
    const own = (declaring?.own ?? declaring?.variable) === held.by;
    return read === held.name ? own : !own || handedOn(read);
  });
}
