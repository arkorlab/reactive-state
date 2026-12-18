import {
  type BinaryExpression,
  type Expression,
  isAccessExpression,
  isArrayLiteralExpression,
  isBigIntLiteral,
  isBinaryExpression,
  isCallExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isEqualityOperator,
  isIdentifier,
  isObjectLiteralExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isRelationalOperator,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isVoidExpression,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import type { NonJson } from './readings.ts';

/**
 * What of a value the authority sends no JSON holds, by a closed rule of its expression's form
 * alone: `undefined`, `NaN`, `Infinity`, a function, a class, `new X(…)`, a pattern, an integer of
 * `BigInt`, a symbol, a list's hole — the value itself, what a list or an object written there
 * holds, what `?:`, `&&`, `||` and `??` answer. It follows no name and no call and computes nothing:
 * what a constant holds, what a call answers and an initializer that throws, the run time reports.
 * The authority checks each state's start and each prop of a reactive component as it renders, and
 * refuses what no JSON holds, a Proxy and an array of another prototype (`unsentIn`,
 * `src/authority/canonical.ts`); the root of a build of no authority refuses what no JSON holds
 * (`toJson`, `src/runtime/json.ts`), and hands on a Proxy or an array of another prototype as a plain
 * copy, as React does. The compile answers by it (`answering-readings.ts`).
 */

/** What no JSON holds by its kind alone. */
const NON_JSON: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrowFunction,
  SyntaxKind.ClassExpression,
  SyntaxKind.FunctionExpression,
  SyntaxKind.NewExpression,
  SyntaxKind.OmittedExpression,
  SyntaxKind.RegularExpressionLiteral,
]);

/** The globals that are no finite number. */
const NOT_FINITE: ReadonlySet<string> = new Set(['Infinity', 'NaN']);

/** The globals whose call makes what no JSON holds. */
const MAKING: ReadonlySet<string> = new Set(['BigInt', 'Symbol', 'Symbol.for']);

/** The signs a number may have. */
const SIGNS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.MinusToken, SyntaxKind.PlusToken]);

/** The operators that answer one of their operands. */
const ANSWERING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The first part of `value` no JSON holds; an `entry` may be `undefined`, which JSON leaves out. */
export function closedNonJson(value: Expression, entry: boolean): NonJson | undefined {
  const at = partOf(value, entry);
  return at === undefined ? undefined : { at, why: 'no JSON holds' };
}

function partOf(value: Expression, entry: boolean): Node | undefined {
  const node = unwrapped(value);
  if (isConditionalExpression(node)) {
    return answerOf(node.whenTrue, entry) ?? answerOf(node.whenFalse, entry);
  }
  if (isBinaryExpression(node)) {
    return operandOf(node, entry);
  }
  if (isArrayLiteralExpression(node)) {
    return node.elements.map((each) => elementOf(each)).find((found) => found !== undefined);
  }
  if (isObjectLiteralExpression(node)) {
    return entryOf(node);
  }
  return isNonJson(node, entry) ? node : undefined;
}

/** Whether `node`, which holds and answers no value written in it, is what no JSON holds. */
function isNonJson(node: Expression, entry: boolean): boolean {
  if (isCallExpression(node)) {
    return MAKING.has(globalNamed(unwrapped(node.expression)) ?? '');
  }
  if (isPrefixUnaryExpression(node)) {
    return SIGNS.has(node.operator) && isNonJsonNumber(unwrapped(node.operand));
  }
  const name = globalNamed(node);
  if (name === 'undefined' || isVoidExpression(node)) {
    return !entry;
  }
  return NON_JSON.has(node.kind) || isNonJsonNumber(node) || name?.startsWith('Symbol.') === true;
}

function isNonJsonNumber(node: Expression): boolean {
  return isBigIntLiteral(node) || NOT_FINITE.has(globalOf(node) ?? '');
}

/** The global `node` reads, or the member of `Symbol`: `Symbol.iterator`. */
function globalNamed(node: Expression): string | undefined {
  if (!isPropertyAccessExpression(node)) {
    return globalOf(node);
  }
  const isSymbols = globalOf(unwrapped(node.expression)) === 'Symbol';
  return isSymbols ? `Symbol.${node.name.text}` : undefined;
}

/** What of a list's element no JSON holds: of a spread, of a list written there alone. */
function elementOf(element: Expression): Node | undefined {
  const isSpread = isSpreadElement(element);
  const value = isSpread ? unwrapped(element.expression) : element;
  return isSpread && !isArrayLiteralExpression(value) ? undefined : partOf(value, false);
}

/**
 * What of an object's entries no JSON holds, the first, those of an object written in a spread among
 * them: but of one a later entry may take the place of, of its key or of a key the code computes,
 * or any other spread.
 */
function entryOf(object: ObjectLiteralExpression): Node | undefined {
  const pending = [...object.properties];
  const found = new Map<string, Node | undefined>();
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isSpreadAssignment(each)) {
      const spread = unwrapped(each.expression);
      if (!isObjectLiteralExpression(spread)) {
        break;
      }
      pending.push(...spread.properties);
    } else if (isComputedPropertyName(each.name)) {
      break;
    } else if (!found.has(each.name.text)) {
      found.set(each.name.text, partOfEntry(each));
    }
  }
  return [...found.values()].findLast((each) => each !== undefined);
}

/** What of an entry no JSON holds: of a method or an accessor, itself. */
function partOfEntry(entry: ObjectLiteralElementLike): Node | undefined {
  if (isPropertyAssignment(entry)) {
    return partOf(entry.initializer, true);
  }
  const isNamed = isShorthandPropertyAssignment(entry) && isIdentifier(entry.name);
  return isNamed ? partOf(entry.name, true) : entry;
}

/** What of what `&&`, `||` and `??` answer no JSON holds: `||` answers no falsy left, `NaN || 1`. */
function operandOf(node: BinaryExpression, entry: boolean): Node | undefined {
  const { kind } = node.operatorToken;
  if (!ANSWERING.has(kind)) {
    return undefined;
  }
  const left =
    kind === SyntaxKind.BarBarToken
      ? undefined
      : partOf(node.left, entry || kind === SyntaxKind.QuestionQuestionToken);
  return left ?? answerOf(node.right, entry);
}

/**
 * What of `value` — an arm of `?:`, a right operand — no JSON holds, where no constant may keep it
 * from running: where each condition over it, in the file, is open (`isOpen`).
 */
function answerOf(value: Expression, entry: boolean): Node | undefined {
  for (let each: Node = value; !isSourceFile(each); each = each.parent) {
    const { parent } = each;
    const isArm = isConditionalExpression(parent) && each !== parent.condition;
    if (isArm && !isOpen(parent.condition)) {
      return undefined;
    }
    if (isBinaryExpression(parent) && each === parent.right && !isOpen(parent.left)) {
      return undefined;
    }
  }
  return partOf(value, entry);
}

/**
 * Whether `condition` compares, reads a member, or is of `&&`, `||` or `??`, past `!`. A name alone
 * may be a constant's that decides it, `DEBUG ? undefined : 1`, and the rule follows none.
 */
function isOpen(condition: Expression): boolean {
  let value = unwrapped(condition);
  while (isPrefixUnaryExpression(value)) {
    value = unwrapped(value.operand);
  }
  if (!isBinaryExpression(value)) {
    return isAccessExpression(value);
  }
  const { kind } = value.operatorToken;
  return isEqualityOperator(kind) || isRelationalOperator(kind) || ANSWERING.has(kind);
}
