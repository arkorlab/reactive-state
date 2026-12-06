import {
  type ArrowFunction,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  type FunctionExpression,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSourceFile,
  isStringLiteral,
  isTypeNode,
  type NewExpression,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { isFunctionLike, returnedBy } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { cutWalk } from './returned-answers.ts';
import type { Path } from './write-paths.ts';

/**
 * What a call of a function of a global of the language's answers where the module replaced that
 * function (`language-answers.ts`): `Object.defineProperty(Promise, 'resolve', { value: … })`,
 * `Array.from = …` or `Array['from'] = …`. Where one statement of a block replaces it, the module
 * names the global nowhere else but to call a function of it, and the call runs after that
 * statement — a statement of the block after it, or a function written in one — what the function
 * it put there answers, of one that answers nothing of what it is handed. Where the call runs before it alone — in a
 * statement before it of the module's top level, which runs once, and in no function written there,
 * which may be called after — the language's. Anything else where the module replaces it.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** The objects a module may reach any global by, which this reading does not follow. */
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['global', 'globalThis', 'self', 'window']);

/** A statement that replaces `name` of the global `owner`, and what it puts there: `undefined` of what the code does not show. */
interface Replacement {
  readonly statement: Node;
  readonly owner: string;
  readonly name: string;
  readonly value: Expression | undefined;
}

/** The text of a key the code spells. */
function spelled(node: Expression): string | undefined {
  const at = unwrapped(node);
  return isStringLiteral(at) || isNoSubstitutionTemplateLiteral(at) ? at.text : undefined;
}

/** The value a descriptor's literal gives: `undefined` of an accessor or of what the code does not show. */
function describedValue(descriptor: Expression | undefined): Expression | undefined {
  const literal = descriptor === undefined ? undefined : unwrapped(descriptor);
  if (literal === undefined || !isObjectLiteralExpression(literal)) {
    return undefined;
  }
  let value: Expression | undefined;
  for (const property of literal.properties) {
    const key =
      isPropertyAssignment(property) && isIdentifier(property.name)
        ? property.name.text
        : undefined;
    if (key === undefined || key === 'get' || key === 'set') {
      return undefined;
    }
    if (key === 'value' && isPropertyAssignment(property)) {
      value = property.initializer;
    }
  }
  return value;
}

/** The key a member's access `target` writes, as the code spells it: none of another. */
function replacedKey(target: Expression): string | undefined {
  if (isPropertyAccessExpression(target)) {
    return target.name.text;
  }
  return isElementAccessExpression(target) ? spelled(target.argumentExpression) : undefined;
}

/** What `statement` replaces of a global, where it is `Object.defineProperty(…)` or an assignment. */
function replacementOf(statement: Node): Replacement | undefined {
  if (!isExpressionStatement(statement)) {
    return undefined;
  }
  const at = unwrapped(statement.expression);
  if (
    isCallExpression(at) &&
    globalPathOf(unwrapped(at.expression))?.join('.') === 'Object.defineProperty'
  ) {
    const [target, key, descriptor] = at.arguments;
    const owner = target === undefined ? undefined : globalPathOf(unwrapped(target))?.join('.');
    const name = key === undefined ? undefined : spelled(key);
    return owner === undefined || name === undefined
      ? undefined
      : { name, owner, statement, value: describedValue(descriptor) };
  }
  if (!isBinaryExpression(at) || at.operatorToken.kind !== SyntaxKind.EqualsToken) {
    return undefined;
  }
  const target = unwrapped(at.left);
  const name = replacedKey(target);
  const owner =
    name !== undefined && (isPropertyAccessExpression(target) || isElementAccessExpression(target))
      ? globalPathOf(unwrapped(target.expression))?.join('.')
      : undefined;
  return owner === undefined || name === undefined
    ? undefined
    : { name, owner, statement, value: at.right };
}

/** Whether each replacement's global is replaced there alone (`replacedThereAlone`), read once. */
const ALONE = new WeakMap<Node, boolean>();

/** Each module's replacements (`replacementsIn`), read once. */
const REPLACEMENTS = new WeakMap<SourceFile, readonly Replacement[]>();

/** Every statement of `file` that replaces a function of a global of the language's, read once. */
function replacementsIn(file: SourceFile): readonly Replacement[] {
  const known = REPLACEMENTS.get(file);
  if (known !== undefined) {
    return known;
  }
  const found: Replacement[] = [];
  const visit = (node: Node): void => {
    const replacement = replacementOf(node);
    if (replacement !== undefined) {
      found.push(replacement);
    }
    node.forEachChild(visit);
  };
  visit(file);
  REPLACEMENTS.set(file, found);
  return found;
}

/** Whether `use`, the global's name, is only called, or a function of it: `G(…)`, `G.x(…)`, `new …`. */
function calledOnly(use: Identifier): boolean {
  const { parent } = use;
  if ((isCallExpression(parent) || isNewExpression(parent)) && parent.expression === use) {
    return true;
  }
  const call = parent.parent;
  return (
    isPropertyAccessExpression(parent) &&
    parent.expression === use &&
    (isCallExpression(call) || isNewExpression(call)) &&
    call.expression === parent
  );
}

/**
 * Whether `file` names the global `owner` nowhere but in `replacement` and to call it or a function
 * of it, and names no object a global may be reached by (`GLOBAL_OBJECTS`): none of its uses
 * may replace it again.
 */
function replacedThereAlone(file: SourceFile, owner: string, replacement: Node): boolean {
  const known = ALONE.get(replacement);
  if (known !== undefined) {
    return known;
  }
  let alone = true;
  const visit = (node: Node): void => {
    // A class's heritage, `extends (…)`, is an expression that runs, though a type node holds it.
    if (
      !alone ||
      node === replacement ||
      (isTypeNode(node) && !isExpressionWithTypeArguments(node))
    ) {
      return;
    }
    const reaches =
      isIdentifier(node) &&
      (node.text === owner ? !calledOnly(node) : GLOBAL_OBJECTS.has(node.text));
    if (reaches) {
      alone = false;
      return;
    }
    node.forEachChild(visit);
  };
  visit(file);
  ALONE.set(replacement, alone);
  return alone;
}

/**
 * The statement of `block` that `node` runs in, or that a function written there (an arrow or a
 * function's expression) holding it is made in: none where a function declared — which may run
 * whenever it is called — lies between them.
 */
function madeIn(node: Node, block: Node): Node | undefined {
  let at = node;
  while (at.parent !== block) {
    const { parent } = at;
    if (
      isSourceFile(parent) ||
      (isFunctionLike(parent) && !isArrowFunction(parent) && !isFunctionExpression(parent))
    ) {
      return undefined;
    }
    at = parent;
  }
  return at;
}

/**
 * Whether `call`, made in `statement` (`madeIn`) before the replacement, runs before it alone: where
 * `statement` is of the module's top level, which runs once, and no function written there holds
 * the call. A block of a loop or of a function runs again, after the replacement; a function written
 * before it may be called after it.
 */
function runsBefore(call: Node, statement: Node): boolean {
  if (!isSourceFile(statement.parent)) {
    return false;
  }
  for (let at = call.parent; at !== statement; at = at.parent) {
    if (isFunctionLike(at)) {
      return false;
    }
  }
  return true;
}

/**
 * Whether `fn` may answer anything it is handed, or answers later: `async`, a generator, a parameter
 * a pattern takes apart, a name of a parameter or `arguments` anywhere in its body.
 */
function readsGiven(fn: ArrowFunction | FunctionExpression): boolean {
  const later =
    fn.modifiers?.some((each) => each.kind === SyntaxKind.AsyncKeyword) === true ||
    (isFunctionExpression(fn) && fn.asteriskToken !== undefined);
  const names = new Set(['arguments']);
  let reads = later;
  for (const each of fn.parameters) {
    if (isIdentifier(each.name)) {
      names.add(each.name.text);
    } else {
      reads = true;
    }
  }
  const visit = (node: Node): void => {
    if (isIdentifier(node) && names.has(node.text)) {
      reads = true;
    }
    node.forEachChild(visit);
  };
  visit(fn.body);
  return reads;
}

/**
 * What `call`, a call of `global`, answers where the module replaces that function of the global
 * (see above), where `path` lands in it; `undefined` where it does not: the caller reads the
 * language's.
 */
export function replacedGlobalAnswer<Reach>(
  call: CallExpression | NewExpression,
  global: string,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] | undefined {
  const at = global.lastIndexOf('.');
  const owner = global.slice(0, Math.max(at, 0));
  if (at <= 0 || owner.includes('.')) {
    return undefined;
  }
  const file = call.getSourceFile();
  const replacements = replacementsIn(file).filter(
    (each) => `${each.owner}.${each.name}` === global,
  );
  const [replacement] = replacements;
  if (replacement === undefined) {
    return undefined;
  }
  const made = madeIn(call, replacement.statement.parent);
  if (
    made === undefined ||
    replacements.length > 1 ||
    !replacedThereAlone(file, owner, replacement.statement)
  ) {
    cutWalk();
    return [];
  }
  if (made.pos > replacement.statement.pos) {
    return replacedWith(replacement.value, path, parts);
  }
  if (runsBefore(call, made)) {
    return undefined;
  }
  cutWalk();
  return [];
}

/**
 * What a function a replacement puts in place answers (see above): what it answers, where it is
 * written there and answers nothing of what it is handed; anything else.
 */
function replacedWith<Reach>(
  value: Expression | undefined,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const fn = value === undefined ? undefined : unwrapped(value);
  if (fn === undefined || (!isArrowFunction(fn) && !isFunctionExpression(fn)) || readsGiven(fn)) {
    cutWalk();
    return [];
  }
  return returnedBy(fn).flatMap((answer) => parts(answer, path));
}
