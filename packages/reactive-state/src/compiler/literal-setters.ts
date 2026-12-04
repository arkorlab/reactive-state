import {
  type Expression,
  type Identifier,
  isBinaryExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isCallExpression,
  isPropertyAccessExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isSetAccessorDeclaration,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  NodeFlags,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type SetAccessorDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { readsOf } from './declared-names.ts';
import { standing, writesInto } from './primitive-writes.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';
import { keyName, memberName } from './write-member-names.ts';
import { ownKind } from './write-reflect-members.ts';

/**
 * Whether a setter of an object's literal, which `Reflect.set(literal, key, value, receiver)` runs in
 * place of a member it puts (`write-member-puts.ts`), may put anything in its `this`, the receiver:
 * it reads `this` or `super` — writes into it, hands it on — anywhere but in a function of its own.
 * The literal is the one `Reflect.set` is handed, written there or a `const`'s, or one it inherits
 * of a prototype it puts in, `{ __proto__: base }`, so too; of a member the literal holds as data,
 * the language puts the value itself. Of a receiver handed apart, a target the code does not show
 * whole — a class's instance, a `let`'s, a prototype it does not show or the code installs later,
 * `Object.setPrototypeOf(target, …)` — may run a setter that puts anything: so may one of a key the
 * code does not spell, of a literal one of whose setters reads its `this`.
 */

/** The globals that install a prototype in what they are handed first. */
const PROTOTYPE_SETTERS: ReadonlySet<string> = new Set([
  'Object.setPrototypeOf',
  'Reflect.setPrototypeOf',
]);

/**
 * The literal `value` is, where the code shows it whole: written there, or a `const`'s the code
 * installs no prototype in after (`reprototyped`).
 */
function literalOf(value: Expression): ObjectLiteralExpression | undefined {
  const at = unwrapped(value);
  if (isObjectLiteralExpression(at)) {
    return at;
  }
  const variable = isIdentifier(at) ? declaringOf(at)?.variable : undefined;
  const list = variable?.parent;
  const constant =
    list !== undefined &&
    isVariableDeclarationList(list) &&
    // eslint-disable-next-line no-bitwise -- TypeScript says `const` in these flags alone.
    (list.flags & NodeFlags.Const) !== 0;
  const declared =
    constant && variable !== undefined && isVariableDeclaration(variable) ? variable : undefined;
  const given = declared?.initializer;
  const literal = given === undefined ? undefined : unwrapped(given);
  return literal !== undefined &&
    declared !== undefined &&
    isObjectLiteralExpression(literal) &&
    !reprototyped(declared)
    ? literal
    : undefined;
}

/**
 * Whether the code installs a prototype in what `declared` holds after it is made:
 * `Object.setPrototypeOf(target, …)`, `Reflect.setPrototypeOf(target, …)`, `target.__proto__ = …`.
 */
function reprototyped(declared: VariableDeclaration): boolean {
  return readsOf(declared).some((read) => {
    const at = standing(read);
    const { parent } = at;
    if (isCallExpression(parent)) {
      const callee = globalPathOf(unwrapped(parent.expression))?.join('.') ?? '';
      const first: Node | undefined = parent.arguments[0];
      return first === at && PROTOTYPE_SETTERS.has(callee);
    }
    return (
      isPropertyAccessExpression(parent) &&
      parent.expression === at &&
      parent.name.text === '__proto__' &&
      writesInto(standing(parent))
    );
  });
}

/** The literals of `target`'s chain the code shows whole: none past one it does not show. */
function chainOf(target: Expression): readonly ObjectLiteralExpression[] | undefined {
  const chain: ObjectLiteralExpression[] = [];
  let given: Expression | undefined = target;
  while (given !== undefined && unwrapped(given).kind !== SyntaxKind.NullKeyword) {
    const at = literalOf(given);
    if (at === undefined) {
      return undefined;
    }
    if (chain.includes(at)) {
      return chain;
    }
    chain.push(at);
    given = prototypeOf(at);
  }
  return chain;
}

/** The prototype `literal` puts in, `{ __proto__: base }`, where it writes one. */
function prototypeOf(literal: ObjectLiteralExpression): Expression | undefined {
  const entry = literal.properties.find((member) => {
    return (
      isPropertyAssignment(member) &&
      !isComputedPropertyName(member.name) &&
      memberName(member.name) === '__proto__'
    );
  });
  return entry !== undefined && isPropertyAssignment(entry) ? entry.initializer : undefined;
}

/**
 * The accessor of `key` of `target` that `Reflect.set` runs in place of a member it puts (see above):
 * its setter, the last the literal writes — `null` of an accessor of no setter, which puts nothing;
 * `undefined` where the literal holds the member as data, or the code shows no accessor of it.
 */
function setterAt(target: Expression, key: string): SetAccessorDeclaration | null | undefined {
  const seen = new Set<Node>();
  for (let at = literalOf(target); at !== undefined && !seen.has(at);) {
    seen.add(at);
    const kind = ownKind(at, key);
    if (kind === 'accessor') {
      const setters = at.properties.filter(
        (member): member is SetAccessorDeclaration =>
          isSetAccessorDeclaration(member) && memberName(member.name) === key,
      );
      return setters.at(-1) ?? null;
    }
    if (kind !== undefined) {
      return undefined;
    }
    const inherited = prototypeOf(at);
    at = inherited === undefined ? undefined : literalOf(inherited);
  }
  return undefined;
}

/** Whether `node` has a `this` of its own: a function but an arrow, a class. */
function ownsThis(node: Node): boolean {
  return (
    isFunctionExpression(node) ||
    isFunctionDeclaration(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isClassExpression(node) ||
    isClassDeclaration(node)
  );
}

/** Whether `setter` reads its `this` or its `super` anywhere but in a function of its own. */
function readsSelf(setter: SetAccessorDeclaration): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found || ownsThis(node)) {
      return;
    }
    found = node.kind === SyntaxKind.ThisKeyword || node.kind === SyntaxKind.SuperKeyword;
    node.forEachChild(visit);
  };
  setter.body?.forEachChild(visit);
  return found;
}

/**
 * How `Reflect.set` puts `key` of `target` in its receiver (see above) — handed one apart, of
 * `receiving`: through a setter that reads its `this` or `super`, which may put anything
 * (`'setter'`), as may a target the code does not show whole, or a key it does not spell of a
 * literal one of whose setters reads its `this`; through an accessor that puts nothing of it
 * (`'none'`); or as data, the value itself (`undefined`).
 */
export function setterPuts(
  target: Expression,
  key: string | undefined,
  receiving = false,
): 'none' | 'setter' | undefined {
  if (receiving) {
    const chain = chainOf(target);
    const reading = chain?.some((literal) =>
      literal.properties.some((member) => isSetAccessorDeclaration(member) && readsSelf(member)),
    );
    if (chain === undefined || (key === undefined && reading === true)) {
      return 'setter';
    }
  }
  const setter = key === undefined ? undefined : setterAt(target, key);
  if (setter === undefined) {
    return undefined;
  }
  return setter !== null && readsSelf(setter) ? 'setter' : 'none';
}

/** How a member put in what a name holds goes in it, through a setter of its literal (see below). */
export type SetterRun =
  | { readonly kind: 'any' }
  | { readonly kind: 'data' }
  | { readonly kind: 'none' }
  | { readonly kind: 'within'; readonly keys: readonly string[] };

/** The operators of an assignment that reads what it writes first: `+=` and its kin. */
const UPDATING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandEqualsToken,
  SyntaxKind.AsteriskAsteriskEqualsToken,
  SyntaxKind.AsteriskEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarEqualsToken,
  SyntaxKind.CaretEqualsToken,
  SyntaxKind.GreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  SyntaxKind.LessThanLessThanEqualsToken,
  SyntaxKind.MinusEqualsToken,
  SyntaxKind.PercentEqualsToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.SlashEqualsToken,
]);

/**
 * The keys of `this` a setter puts what it is handed at, where it reads its `this` for that alone:
 * `set count(value) { this.stored = value; }`; none where it reads its `this` otherwise.
 */
function handedAt(setter: SetAccessorDeclaration): readonly string[] | undefined {
  const [parameter] = setter.parameters;
  if (
    parameter === undefined ||
    !isIdentifier(parameter.name) ||
    assignedTo(parameter).length > 0
  ) {
    return undefined;
  }
  let keys: string[] | undefined = [];
  const visit = (node: Node): void => {
    if (keys === undefined || ownsThis(node)) {
      return;
    }
    if (node.kind === SyntaxKind.SuperKeyword) {
      keys = undefined;
      return;
    }
    if (node.kind === SyntaxKind.ThisKeyword) {
      const at = standing(node);
      const access = at.parent;
      const key = isPropertyAccessExpression(access) ? access.name.text : undefined;
      const assignment = standing(access).parent;
      const value = isBinaryExpression(assignment) ? unwrapped(assignment.right) : undefined;
      const put =
        key !== undefined &&
        isPropertyAccessExpression(access) &&
        access.expression === at &&
        isBinaryExpression(assignment) &&
        assignment.left === standing(access) &&
        assignment.operatorToken.kind === SyntaxKind.EqualsToken &&
        value !== undefined &&
        isIdentifier(value) &&
        declaringOf(value)?.variable === parameter;
      if (put) {
        keys.push(key);
      } else {
        keys = undefined;
      }
      return;
    }
    node.forEachChild(visit);
  };
  setter.body?.forEachChild(visit);
  return keys;
}

/**
 * The value a literal of the name's (`target`) holds along `keys`, member by member; none past one
 * it does not show.
 */
function heldAlong(
  target: Expression,
  keys: readonly (string | undefined)[],
): Expression | undefined {
  let at: Expression | undefined = target;
  for (const key of keys) {
    const literal: ObjectLiteralExpression | undefined =
      at === undefined || key === undefined ? undefined : literalOf(at);
    const member: ObjectLiteralElementLike | undefined = literal?.properties.findLast(
      (each) => isPropertyAssignment(each) && memberName(each.name) === key,
    );
    at = member !== undefined && isPropertyAssignment(member) ? member.initializer : undefined;
  }
  return at;
}

/**
 * How a member a write puts at `keys` of what `target` holds goes in it, as an assignment or
 * `Object.assign` puts it, of the literal along the keys but the last (`heldAlong`): through a setter
 * that reads its `this` or `super` but to put what it is handed at keys of it, anything (`any`) — of a
 * key the code does not spell, of any such setter of the literal's chain; through one that does, at
 * those keys (`within`); through an accessor that puts nothing (`none`); else as data (`data`).
 */
export function setterAlong(target: Expression, keys: readonly (string | undefined)[]): SetterRun {
  const holder = heldAlong(target, keys.slice(0, -1));
  if (holder === undefined) {
    return { kind: 'data' };
  }
  const key = keys.at(-1);
  if (key === undefined) {
    const reading = chainOf(holder)?.some((literal) =>
      literal.properties.some((member) => isSetAccessorDeclaration(member) && readsSelf(member)),
    );
    return reading === true ? { kind: 'any' } : { kind: 'data' };
  }
  const setter = setterAt(holder, key);
  if (setter === undefined) {
    return { kind: 'data' };
  }
  if (setter === null || !readsSelf(setter)) {
    return { kind: 'none' };
  }
  const within = handedAt(setter);
  return within === undefined ? { kind: 'any' } : { keys: within, kind: 'within' };
}

/**
 * Whether the code updates a member of what `name` holds through a setter of its literal that reads
 * its `this` (`setterAlong`) — a compound assignment, `local.target += id`, an increment,
 * `local.count++` — which puts what the code does not show what it is.
 */
export function settersUpdated(name: Identifier): boolean {
  const declared = declaringOf(name)?.variable;
  if (declared === undefined || !isVariableDeclaration(declared)) {
    return false;
  }
  return readsOf(declared).some((read) => {
    const keys: (string | undefined)[] = [];
    let at = standing(read);
    for (
      let access = at.parent;
      (isPropertyAccessExpression(access) || isElementAccessExpression(access)) &&
      access.expression === at;
      access = at.parent
    ) {
      keys.push(
        isPropertyAccessExpression(access) ? access.name.text : keyName(access.argumentExpression),
      );
      at = standing(access);
    }
    const { parent } = at;
    const updated =
      (isBinaryExpression(parent) &&
        parent.left === at &&
        UPDATING.has(parent.operatorToken.kind)) ||
      ((isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) &&
        (parent.operator === SyntaxKind.PlusPlusToken ||
          parent.operator === SyntaxKind.MinusMinusToken));
    const run = updated && keys.length > 0 ? setterAlong(name, keys).kind : 'data';
    return run === 'any' || run === 'within';
  });
}
