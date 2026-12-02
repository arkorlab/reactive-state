import {
  type BinaryExpression,
  type CallExpression,
  type CaseClause,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  type NewExpression,
  type Node,
  type SourceFile,
  type Statement,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isCaseBlock,
  isCaseClause,
  isDeleteExpression,
  isElementAccessExpression,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isIfStatement,
  isNewExpression,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isSwitchStatement,
  isThrowStatement,
  isTypeAssertion,
  isTypeNode,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { type FrameDeclaration, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import {
  containsOrigin,
  handsBagToUnknown,
  hasProxyOrigin,
  originsOf,
  sharesOrigin,
} from './native-proto-aliases.ts';
import { patternLeafTargets } from './native-proto-member-writes.ts';
import { overridesHasOwnProperty } from './native-proto-own-methods.ts';
import { writtenArgumentBy, writtenBy } from './written.ts';

/**
 * Whether a runtime check the code shows before a member write narrows the key to a number, to
 * safe written texts, or to an own key of an unmutated receiver whose `hasOwnProperty` is native,
 * with no write or in-place mutation of the key between the check and the member write.
 */

const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Strict comparisons with a written text: whether each holds where the key equals it. */
const EQUALITY = new Map([
  [SyntaxKind.EqualsEqualsEqualsToken, true],
  [SyntaxKind.ExclamationEqualsEqualsToken, false],
]);

interface Guard {
  readonly key: Identifier;
  readonly keyDecl: FrameDeclaration;
  readonly keyOrigins: ReadonlySet<Node>;
  readonly localKey: boolean;
  readonly object: Expression;
  /** Where the key's binding is written after its declaration (`bindingWrites`). */
  readonly writes: readonly Node[];
  /** Where any object or array `key` may hold is mutated in place. */
  readonly inPlaceWrites: readonly Node[];
  readonly owner: Node;
  /** Earlier element access site (`const slot = bag[k]`) when checking guards around `writeSite`. */
  readonly earliest?: Node;
}

interface GuardSites {
  readonly calls: readonly (CallExpression | NewExpression)[];
  readonly mutations: readonly Node[];
  readonly names: ReadonlyMap<string, readonly Identifier[]>;
}

const GUARD_SITES = new WeakMap<SourceFile, GuardSites>();

/** Index the written binding and effect sites once for each immutable source tree. */
function guardSites(file: SourceFile): GuardSites {
  const known = GUARD_SITES.get(file);
  if (known !== undefined) return known;
  const calls: (CallExpression | NewExpression)[] = [];
  const mutations: Node[] = [];
  const names = new Map<string, Identifier[]>();
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (isIdentifier(node) && writtenName(node)) {
      const writes = names.get(node.text) ?? [];
      writes.push(node);
      names.set(node.text, writes);
    }
    if (isCallExpression(node) || isNewExpression(node)) {
      calls.push(node);
      mutations.push(node);
    } else if (mutationSyntax(node)) {
      mutations.push(node);
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  const sites = { calls, mutations, names };
  GUARD_SITES.set(file, sites);
  return sites;
}

/** Member changes and spread copies retain the original nodes for each guard's origin proof. */
function mutationSyntax(node: Node): boolean {
  return (
    isDeleteExpression(node) ||
    isSpreadAssignment(node) ||
    isForInStatement(node) ||
    isForOfStatement(node) ||
    isPrefixUnaryExpression(node) ||
    isPostfixUnaryExpression(node) ||
    (isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind))
  );
}

/** Whether `declared` is reassigned anywhere after its initial binding. */
export function bindingWritten(name: Identifier, declared: FrameDeclaration): boolean {
  return bindingWrites(name, declared).length > 0;
}

/**
 * Whether a check the code shows before `access` (or `writeSite` when `key` and receiver are
 * unchanged since `access`) narrows `key` away from prototype names.
 */
export function checkedProtoKey(
  key: Expression,
  access: ElementAccessExpression,
  writeSite?: Node,
): boolean {
  if (!isIdentifier(key)) return false;
  const keyDecl = frameDeclarationOf(key);
  if (keyDecl === undefined) return false;
  const owner = executionOwner(access);
  const keyOrigins = originsOf(key);
  const localKey = [...keyOrigins].every((each) => ownerOf(each) === owner);
  const guard: Guard = {
    key,
    keyDecl,
    keyOrigins,
    localKey,
    object: unwrapped(access.expression),
    writes: bindingWrites(key, keyDecl),
    inPlaceWrites: inPlaceKeyWrites(key.getSourceFile(), keyOrigins),
    owner,
  };
  if (guardedAround(access, guard)) return true;
  if (writeSite === undefined || writeSite === access) return false;
  if (access.pos >= writeSite.pos || ownerOf(writeSite) !== owner) return false;
  return guardedAround(writeSite, { ...guard, earliest: access });
}

function guardedAround(site: Node, guard: Guard): boolean {
  for (
    let at = site.parent, within: Node = site;
    !isSourceFile(at) && !isAnswering(at);
    within = at, at = at.parent
  )
    if (guardedAt(at, within, guard)) return true;
  return false;
}

/** Whether `at`, around the write within `within`, narrows the key before the write runs. */
function guardedAt(at: Node, within: Node, guard: Guard): boolean {
  if (isIfStatement(at)) {
    const otherwise: Node | undefined = at.elseStatement;
    const narrowed =
      within === at.thenStatement
        ? narrows(at.expression, guard, true, at)
        : within === otherwise && narrows(at.expression, guard, false, at);
    return narrowed && unwrittenSince(at, guard);
  }
  if (!isBlock(at) && !isCaseClause(at)) return false;
  if (isCaseClause(at) && writtenCase(at, guard)) return unwrittenSince(at.parent, guard);
  const index = at.statements.indexOf(within as Statement);
  const earlier = index <= 0 ? [] : at.statements.slice(0, index);
  return earlier.some((each) => earlyExit(each, guard) && unwrittenSince(each, guard));
}

function ownerOf(node: Node): Node {
  return isSourceFile(node) ? node : executionOwner(node);
}

function beforeCheck(node: Node, check: Node, guard: Guard, declared: FrameDeclaration): boolean {
  return node.pos < check.pos && ownerOf(node) === guard.owner && ownerOf(declared) === guard.owner;
}

function cutoffOf(check: Node, guard: Guard): Node {
  return guard.earliest !== undefined && guard.earliest.pos < check.pos ? guard.earliest : check;
}

/** Whether no write or in-place mutation of the key can come after `check` (or `earliest`). */
function unwrittenSince(check: Node, guard: Guard): boolean {
  const cutoff = cutoffOf(check, guard);
  const bindingUnchanged = guard.writes.every((each) =>
    beforeCheck(each, cutoff, guard, guard.keyDecl),
  );
  if (!bindingUnchanged) return false;
  return guard.inPlaceWrites.every(
    (each) => guard.localKey && beforeCheck(each, cutoff, guard, guard.keyDecl),
  );
}

function inPlaceKeyWrites(file: SourceFile, keyOrigins: ReadonlySet<Node>): readonly Node[] {
  if (keyOrigins.size === 0) return [];
  return guardSites(file).mutations.filter((node) => mutatesKeyOrigin(node, keyOrigins));
}

function mutatesKeyOrigin(node: Node, keyOrigins: ReadonlySet<Node>): boolean {
  if (isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind))
    return writesMemberOfOrigin(node.left, keyOrigins);
  if ((isForInStatement(node) || isForOfStatement(node)) && isExpression(node.initializer))
    return writesMemberOfOrigin(node.initializer, keyOrigins);
  if (
    (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
    (node.operator === SyntaxKind.PlusPlusToken || node.operator === SyntaxKind.MinusMinusToken)
  )
    return isOriginMember(node.operand, keyOrigins);
  if (isDeleteExpression(node)) return isOriginMember(node.expression, keyOrigins);
  if (!isCallExpression(node) && !isNewExpression(node)) return false;
  const written = [writtenBy(node), ...writtenArgumentBy(node)];
  return written.some(
    (each) => each !== undefined && isExpression(each) && sharesOrigin(each, keyOrigins),
  );
}

function isAssignmentOperator(kind: SyntaxKind): boolean {
  return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment;
}

function writesMemberOfOrigin(target: Expression, origins: ReadonlySet<Node>): boolean {
  return patternLeafTargets(target).some((leaf) => isOriginMember(leaf, origins));
}

function isOriginMember(target: Expression, origins: ReadonlySet<Node>): boolean {
  const member = unwrapped(target);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  return sharesOrigin(member.expression, origins);
}

/** Where a name's binding is written: by an assignment of any operator, `++`, `--`, a pattern. */
function bindingWrites(name: Identifier, declared: FrameDeclaration): readonly Node[] {
  const written = guardSites(name.getSourceFile()).names.get(name.text) ?? [];
  return written.filter((node) => frameDeclarationOf(node) === declared);
}

/** Whether a name is what an assignment, `++`/`--`, a destructuring or a `for` head writes. */
function writtenName(name: Identifier): boolean {
  let at: Node = name;
  while (assignmentContainer(at)) at = at.parent;
  const { parent } = at;
  if (isBinaryExpression(parent) && parent.left === at) {
    const kind = parent.operatorToken.kind;
    return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment;
  }
  if (isForInStatement(parent) || isForOfStatement(parent)) return parent.initializer === at;
  return (
    (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) &&
    (parent.operator === SyntaxKind.PlusPlusToken || parent.operator === SyntaxKind.MinusMinusToken)
  );
}

function assignmentContainer(target: Node): boolean {
  const { parent } = target;
  return (
    isParenthesizedExpression(parent) ||
    isAsExpression(parent) ||
    isTypeAssertion(parent) ||
    isNonNullExpression(parent) ||
    isSatisfiesExpression(parent) ||
    isArrayLiteralExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    isSpreadElement(parent) ||
    isSpreadAssignment(parent) ||
    (isPropertyAssignment(parent) && parent.initializer === target) ||
    (isShorthandPropertyAssignment(parent) && parent.name === target)
  );
}

/** A `case` of safe written texts alone, from the switch's first, of a switch on the key. */
function writtenCase(clause: CaseClause, guard: Guard): boolean {
  const block: Node = clause.parent;
  const switched: Node | undefined = isCaseBlock(block) ? block.parent : undefined;
  if (switched === undefined || !isCaseBlock(block) || !isSwitchStatement(switched)) return false;
  const clauses: readonly Node[] = block.clauses;
  return (
    sameName(switched.expression, guard.key) &&
    clauses
      .slice(0, clauses.indexOf(clause) + 1)
      .every((each) => isCaseClause(each) && literal(each.expression))
  );
}

function earlyExit(statement: Statement, guard: Guard): boolean {
  return (
    isIfStatement(statement) &&
    statement.elseStatement === undefined &&
    exits(statement.thenStatement) &&
    narrows(statement.expression, guard, false, statement)
  );
}

function exits(statement: Statement): boolean {
  let current: Statement | undefined = statement;
  while (current !== undefined) {
    if (isReturnStatement(current) || isThrowStatement(current)) return true;
    current = isBlock(current) ? current.statements.at(-1) : undefined;
  }
  return false;
}

/** Whether a condition, where it `holds` (or fails), narrows the key. */
function narrows(condition: Expression, guard: Guard, holds: boolean, check: Node): boolean {
  const value = unwrapped(condition);
  if (isPrefixUnaryExpression(value)) {
    return (
      value.operator === SyntaxKind.ExclamationToken && narrows(value.operand, guard, !holds, check)
    );
  }
  if (!isBinaryExpression(value))
    return holds && isCallExpression(value) && ownCheck(value, guard, check);
  const operator = value.operatorToken.kind;
  const logical = narrowsLogical(value, guard, holds, check);
  if (logical !== undefined) return logical;
  return EQUALITY.get(operator) === holds && comparesLiteral(value.left, value.right, guard);
}

function narrowsLogical(
  value: BinaryExpression,
  guard: Guard,
  holds: boolean,
  check: Node,
): boolean | undefined {
  const operator = value.operatorToken.kind;
  if (operator !== SyntaxKind.BarBarToken && operator !== SyntaxKind.AmpersandAmpersandToken)
    return undefined;
  const left = narrows(value.left, guard, holds, check);
  const right = narrows(value.right, guard, holds, check);
  const both = operator === SyntaxKind.BarBarToken ? holds : !holds;
  return both ? left && right : left || right;
}

function comparesLiteral(left: Expression, right: Expression, guard: Guard): boolean {
  return (
    (sameName(left, guard.key) && literal(right)) || (literal(left) && sameName(right, guard.key))
  );
}

/** `['a', 'b'].includes(key)`, or `Object.hasOwn`, `hasOwnProperty` of an unchanged receiver. */
function ownCheck(call: CallExpression, guard: Guard, check: Node): boolean {
  const callee = unwrapped(call.expression);
  const [first, second] = call.arguments;
  const receiver = isPropertyAccessExpression(callee) ? unwrapped(callee.expression) : undefined;
  const method = isPropertyAccessExpression(callee) ? callee.name.text : undefined;
  if (method === 'includes' && receiver !== undefined && isArrayLiteralExpression(receiver))
    return receiver.elements.every((each) => literal(each)) && sameName(first, guard.key);
  if (!isIdentifier(guard.object)) return false;
  if (method === 'hasOwnProperty') {
    return (
      sameName(receiver, guard.object) &&
      sameName(first, guard.key) &&
      !overridesHasOwnProperty(guard.object, call) &&
      keyUnexposedExcept(call, guard) &&
      receiverUnchangedSince(check, guard, guard.object, call)
    );
  }
  return (
    isStaticOwnCall(callee, method, receiver) &&
    sameName(first, guard.object) &&
    sameName(second, guard.key) &&
    keyUnexposedExcept(call, guard) &&
    receiverUnchangedSince(check, guard, guard.object, call)
  );
}

function keyUnexposedExcept(ownCall: CallExpression, guard: Guard): boolean {
  if (hasProxyOrigin(guard.keyOrigins)) return false;
  return guardSites(ownCall.getSourceFile()).calls.every(
    (node) => node === ownCall || !handsBagToUnknown(node, guard.keyOrigins),
  );
}

function isStaticOwnCall(
  callee: Expression,
  method: string | undefined,
  receiver: Expression | undefined,
): boolean {
  const native = nativeCallableSource(callee).path?.join('.');
  if (native === 'Object.hasOwn' || native === 'Object.prototype.hasOwnProperty.call') return true;
  return (
    method === 'call' &&
    receiver !== undefined &&
    nativeCallableSource(receiver).path?.join('.') === 'Object.prototype.hasOwnProperty'
  );
}

function literal(node: Expression | undefined): boolean {
  const value = node === undefined ? undefined : unwrapped(node);
  if (value === undefined) return false;
  if (isNumericLiteral(value)) return true;
  return (
    (isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value)) &&
    !PROTOTYPE_KEYS.has(value.text)
  );
}

function sameName(node: Expression | undefined, key: Identifier): boolean {
  const value = node === undefined ? undefined : unwrapped(node);
  if (value === undefined || !isIdentifier(value) || value.text !== key.text) return false;
  const declared = frameDeclarationOf(value);
  return declared !== undefined && declared === frameDeclarationOf(key);
}

interface BagCheck {
  readonly bagDecl: FrameDeclaration;
  readonly bagOrigins: ReadonlySet<Node>;
  readonly localBag: boolean;
  readonly ownCall: CallExpression;
}

/** Whether `bag` is neither reassigned nor stripped of its checked own key after `check`. */
function receiverUnchangedSince(
  check: Node,
  guard: Guard,
  bag: Identifier,
  ownCall: CallExpression,
): boolean {
  const cutoff = cutoffOf(check, guard);
  const bagDecl = frameDeclarationOf(bag);
  if (bagDecl === undefined) return false;
  if (bindingWrites(bag, bagDecl).some((each) => !beforeCheck(each, cutoff, guard, bagDecl)))
    return false;
  const bagOrigins = originsOf(bag);
  if (hasProxyOrigin(bagOrigins) || ownCallKeyContains(ownCall, bagOrigins)) return false;
  const localBag = [...bagOrigins].every((each) => ownerOf(each) === guard.owner);
  return bagTreeUnchanged(bag.getSourceFile(), cutoff, guard, {
    bagDecl,
    bagOrigins,
    localBag,
    ownCall,
  });
}

function ownCallKeyContains(ownCall: CallExpression, bagOrigins: ReadonlySet<Node>): boolean {
  const callee = unwrapped(ownCall.expression);
  const method = isPropertyAccessExpression(callee) ? callee.name.text : undefined;
  const keyArg = method === 'hasOwnProperty' ? ownCall.arguments[0] : ownCall.arguments[1];
  return keyArg !== undefined && containsOrigin(keyArg, bagOrigins);
}

function bagTreeUnchanged(
  file: SourceFile,
  cutoff: Node,
  guard: Guard,
  bagCheck: BagCheck,
): boolean {
  const { bagDecl, bagOrigins, localBag, ownCall } = bagCheck;
  for (const node of guardSites(file).mutations) {
    if (
      node !== ownCall &&
      (isCallExpression(node) || isNewExpression(node)) &&
      handsBagToUnknown(node, bagOrigins)
    )
      return false;
    if (removesCheckedOwnKey(node, bagOrigins)) {
      const earlier = localBag && beforeCheck(node, cutoff, guard, bagDecl);
      if (!earlier) return false;
    }
  }
  return true;
}

function removesCheckedOwnKey(node: Node, bagOrigins: ReadonlySet<Node>): boolean {
  if (isDeleteExpression(node)) return deletesBagProperty(node.expression, bagOrigins);
  if (isSpreadAssignment(node)) return sharesOrigin(node.expression, bagOrigins);
  if (!isCallExpression(node) && !isNewExpression(node)) return false;
  const written = [writtenBy(node), ...writtenArgumentBy(node)];
  return written.some(
    (each) => each !== undefined && isExpression(each) && sharesOrigin(each, bagOrigins),
  );
}

function deletesBagProperty(target: Expression, bagOrigins: ReadonlySet<Node>): boolean {
  const member = unwrapped(target);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  if (!sharesOrigin(member.expression, bagOrigins)) return false;
  const name = frameMemberName(member);
  return name === undefined || name === '__proto__';
}
