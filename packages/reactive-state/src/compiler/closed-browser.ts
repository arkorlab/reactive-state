import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isEnumDeclaration,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportClause,
  isImportSpecifier,
  isJsxAttribute,
  isJsxExpression,
  isMethodDeclaration,
  isNamespaceImport,
  isParameterDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { namesHook } from './browser-only.ts';
import { DEPENDING_HOOKS, DEPENDING_THIRD } from './closed-kept-lists.ts';
import { opensWith } from './operation-handing.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * What of a component's browser part runs in the browser alone, as the closed rule of what nothing
 * tracks skips it (`closed-untracked.ts`): a function written in place where React hands it to the
 * browser — the value of an event's, a ref's or a form's action's attribute, of any element, a
 * component's too, or the first argument of an effect of React's — and a function a `const` holds,
 * written in place, or a function's declaration, each read of whose name stands in such code:
 * `const onSave = () => …` of `<button onClick={onSave}>`. A name is followed no further than the
 * function it stands in, and by the reads of its text there alone: a name declared there again, or
 * read anywhere else — called, handed to another prop, returned — runs as the part renders. A
 * function of a module's top level is read so of the module's whole, where it exports none of it
 * and some code of it reads it: `async function signOut() { await fetch(…); }` of
 * `<button onClick={() => void signOut()}>`. A
 * function React's `useCallback` is handed is the one it hands back: the function of the `const`
 * that holds it, read as any other. A hook's list of what its callback depends on, `[onSave]`, is no
 * read: React compares it alone.
 *
 * A function handed so that opens with `'use server'`, `<form action={save}>`, is a Server Function:
 * a person's action runs it on the server, and no render does. The server runs a cached function,
 * of `'use cache'`, too, where the browser calls it by its reference. Each is skipped where what a
 * render reads is asked (`runsInBrowser`), and, with what it calls, is none of it where what the
 * server runs at any time is (`runsOffServer`): what one request of it writes, another's render may
 * read.
 */

/** Which code is asked of: what a render runs, or what the server runs at any time. */
type Asked = 'rendered' | 'served';

/**
 * The attributes whose function React hands to the browser alone, never calling it as it renders:
 * an event's, `on` then a capital, `onClick`; a ref; a form's action, `action`, `formAction`.
 */
const BROWSER_ATTRIBUTE = /^(?:on[A-Z]|(?:action|formAction|ref)$)/u;

/** React's hooks whose first argument runs after a render alone: its effects. */
const EFFECTS: ReadonlySet<string> = new Set([
  'useEffect',
  'useInsertionEffect',
  'useLayoutEffect',
]);

/** The directives of a function the server runs, whoever calls it: a Server Function's, a cache's. */
const SERVED = /^use (?:server$|cache(?::|$))/u;

/** React's hook that hands back the function it is given first, which the component may call. */
const CALLBACKS: ReadonlySet<string> = new Set(['useCallback']);

/** A function a name holds, whose code runs in the browser alone where it is read so. */
interface Held {
  /** The function that runs: a `const`'s initializer, what `useCallback` is handed, the declaration. */
  readonly body: Node;
  /** The reads of the name where it stands (`scopeOf`), but those React only compares. */
  readonly reads: readonly Identifier[];
}

/** Each file's functions held by a name that run in the browser alone, as each is asked, read once. */
const HELD: Readonly<Record<Asked, WeakMap<SourceFile, ReadonlySet<Node>>>> = {
  rendered: new WeakMap(),
  served: new WeakMap(),
};

/** Whether `node`, past what wraps it alike, stands where React hands it to the browser alone. */
function handedToBrowser(node: Node): boolean {
  const { at, parent } = useOf(node);
  if (isJsxExpression(parent)) {
    const attribute = parent.parent;
    return (
      isJsxAttribute(attribute) &&
      isIdentifier(attribute.name) &&
      BROWSER_ATTRIBUTE.test(attribute.name.text)
    );
  }
  return (
    isCallExpression(parent) &&
    isExpression(at) &&
    parent.arguments[0] === at &&
    namesHook(parent.expression, EFFECTS)
  );
}

/** Whether the server runs `node` by its directive, as `asked` tells it from the browser's code. */
function isServed(node: Node, asked: Asked): boolean {
  return asked === 'served' && opensWith(node, (directive) => SERVED.test(directive));
}

/** Whether `node` is a function written in place where React hands it to the browser alone. */
function isBrowserFunction(node: Node, asked: Asked): boolean {
  return (
    (isArrowFunction(node) || isFunctionExpression(node)) &&
    handedToBrowser(node) &&
    !isServed(node, asked)
  );
}

/** Whether `node` is a function that has parameters and a body of its own: any but a class. */
function isFunction(node: Node): boolean {
  return (
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isFunctionDeclaration(node) ||
    isMethodDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node)
  );
}

/** The function `node` stands in, the nearest around it; none at a module's top level. */
function functionOf(node: Node): Node | undefined {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (isFunction(at)) {
      return at;
    }
  }
  return undefined;
}

/** Whether `identifier` is the name a declaration gives: a variable, a parameter, an import. */
function declares(identifier: Identifier): boolean {
  const { parent } = identifier;
  return (
    (isVariableDeclaration(parent) ||
      isParameterDeclaration(parent) ||
      isBindingElement(parent) ||
      isFunctionDeclaration(parent) ||
      isFunctionExpression(parent) ||
      isClassDeclaration(parent) ||
      isClassExpression(parent) ||
      isEnumDeclaration(parent) ||
      isImportClause(parent) ||
      isImportSpecifier(parent) ||
      isNamespaceImport(parent)) &&
    parent.name === identifier
  );
}

/** The function `value` is written as, or the one React's `useCallback`, called of it, hands back. */
function functionIn(value: Expression): Node | undefined {
  let made: Expression | undefined = insideOf(value);
  if (isCallExpression(made) && namesHook(made.expression, CALLBACKS)) {
    const [given] = made.arguments;
    made = given === undefined ? undefined : insideOf(given);
  }
  return made !== undefined && (isArrowFunction(made) || isFunctionExpression(made))
    ? made
    : undefined;
}

/** The name of `node` and the function it holds, where it is a `const` of one or a declaration. */
function heldBy(node: Node): { readonly name: Identifier; readonly body: Node } | undefined {
  if (isFunctionDeclaration(node)) {
    return node.name === undefined || node.body === undefined
      ? undefined
      : { body: node, name: node.name };
  }
  if (
    !isVariableDeclaration(node) ||
    !isIdentifier(node.name) ||
    node.initializer === undefined ||
    !isVariableDeclarationList(node.parent) ||
    !/^const\s/u.test(node.parent.getText())
  ) {
    return undefined;
  }
  const body = functionIn(node.initializer);
  return body === undefined ? undefined : { body, name: node.name };
}

/**
 * Whether React's hook `callee` only compares what it is handed at `place`: its list of what its
 * callback depends on.
 */
export function comparesAt(callee: Expression, place: number): boolean {
  return (
    (place === 1 && namesHook(callee, DEPENDING_HOOKS)) ||
    (place === 2 && namesHook(callee, DEPENDING_THIRD))
  );
}

/** Whether `read` is an element of a hook's list of what its callback depends on (`comparesAt`). */
function isCompared(read: Identifier): boolean {
  const { parent: list } = useOf(read);
  if (!isArrayLiteralExpression(list)) {
    return false;
  }
  const { at, parent: call } = useOf(list);
  return (
    isCallExpression(call) &&
    isExpression(at) &&
    comparesAt(call.expression, call.arguments.indexOf(at))
  );
}

/** Whether `statement`, of functions, is exported: `export`, `export default`. */
function isExported(statement: Node): boolean {
  return (
    (isFunctionDeclaration(statement) || isVariableStatement(statement)) &&
    statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true
  );
}

/**
 * Where the name `node` declares is read: the function it stands in, or, of a statement of the
 * module's top level no modifier exports, the module's whole. None of any other's: what a module
 * exports another may call, and a namespace's is read as a member of it.
 */
function scopeOf(node: Node): Node | undefined {
  const within = functionOf(node);
  if (within !== undefined) {
    return within;
  }
  const statement = isVariableDeclaration(node) ? node.parent.parent : node;
  const { parent } = statement;
  return isSourceFile(parent) && !isExported(statement) ? parent : undefined;
}

/** Whether `node` stands within `root`, or is it. */
function isWithin(node: Node, root: Node): boolean {
  for (let at: Node = node; !isSourceFile(at); at = at.parent) {
    if (at === root) {
      return true;
    }
  }
  return isSourceFile(root);
}

/** The identifiers of `sourceFile` outside its types, by their text. */
function identifiersOf(sourceFile: SourceFile): ReadonlyMap<string, readonly Identifier[]> {
  const found = new Map<string, Identifier[]>();
  const visit = (node: Node): void => {
    if (isTypeOnly(node)) {
      return;
    }
    if (isIdentifier(node)) {
      const { text } = node;
      const named = found.get(text);
      if (named === undefined) {
        found.set(text, [node]);
      } else {
        named.push(node);
      }
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return found;
}

/**
 * The functions `sourceFile` holds by a name, with the reads of the name where it stands
 * (`scopeOf`): of a name declared there once alone, and of the module's top level, read there.
 */
function heldIn(sourceFile: SourceFile): readonly Held[] {
  const identifiers = identifiersOf(sourceFile);
  const held: Held[] = [];
  const visit = (node: Node): void => {
    const holding = heldBy(node);
    const within = holding === undefined ? undefined : scopeOf(node);
    if (holding !== undefined && within !== undefined) {
      const there = (identifiers.get(holding.name.text) ?? []).filter((each) =>
        isWithin(each, within),
      );
      if (there.filter((each) => declares(each)).length === 1) {
        const reads = there.filter(
          (each) => !declares(each) && readsBinding(each) && !isCompared(each),
        );
        if (reads.length > 0 || !isSourceFile(within)) {
          held.push({ body: holding.body, reads });
        }
      }
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return held;
}

/**
 * Whether `read` stands in the code of the browser alone: handed to the browser where it stands, or
 * within a function written in place that is, or within one of `bodies` — the nearest around it but
 * a Server Function's, whose code the server runs (`isServed`).
 */
function readInBrowser(read: Identifier, bodies: ReadonlySet<Node>, asked: Asked): boolean {
  if (handedToBrowser(read)) {
    return true;
  }
  for (let at: Node = read.parent; !isSourceFile(at) && !isServed(at, asked); at = at.parent) {
    if (bodies.has(at) || isBrowserFunction(at, asked)) {
      return true;
    }
  }
  return false;
}

/**
 * The functions `sourceFile` holds by a name (`heldIn`) that run in the browser alone: each read
 * of whose name stands in the browser's code (`readInBrowser`) — all of them taken for so first, but
 * a Server Function (`isServed`), and each one a read outside it is found of dropped, until none is.
 */
function heldInBrowser(sourceFile: SourceFile, asked: Asked): ReadonlySet<Node> {
  let bodies = HELD[asked].get(sourceFile);
  if (bodies === undefined) {
    let kept = heldIn(sourceFile).filter((each) => !isServed(each.body, asked));
    for (let changed = true; changed;) {
      const taken = new Set(kept.map((each) => each.body));
      const before = kept.length;
      kept = kept.filter((each) => each.reads.every((read) => readInBrowser(read, taken, asked)));
      changed = kept.length !== before;
    }
    bodies = new Set(kept.map((each) => each.body));
    HELD[asked].set(sourceFile, bodies);
  }
  return bodies;
}

/** Whether `node` is the browser's code alone, as `asked` (see above). */
function isBrowserCode(node: Node, asked: Asked): boolean {
  if (isBrowserFunction(node, asked)) {
    return true;
  }
  return (
    (isArrowFunction(node) || isFunctionExpression(node) || isFunctionDeclaration(node)) &&
    heldInBrowser(node.getSourceFile(), asked).has(node)
  );
}

/**
 * Whether no render runs `node`: a function written in place where React hands it to the browser
 * (`handedToBrowser`), or one a name holds, each read of which stands in the browser's code
 * (`heldInBrowser`) — a Server Function handed so among them.
 */
export function runsInBrowser(node: Node): boolean {
  return isBrowserCode(node, 'rendered');
}

/**
 * Whether the server never runs `node`: as `runsInBrowser` reads it, but for a function that opens
 * with `'use server'` or `'use cache'`, which the server runs as the browser calls it, and what it
 * alone calls.
 */
export function runsOffServer(node: Node): boolean {
  return isBrowserCode(node, 'served');
}
