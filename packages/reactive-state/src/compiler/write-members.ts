import {
  type AwaitExpression,
  type BinaryExpression,
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type ForOfStatement,
  type Identifier,
  type NewExpression,
  type SpreadElement,
  type VariableDeclaration,
  type YieldExpression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isMethodDeclaration,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
  isSetAccessorDeclaration,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { literalName, unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { globalPathOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { assignmentPatternDefault } from './framed-assignment-patterns.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { ANY_FIELD } from './framed-pattern-members.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import {
  assignArguments,
  assignedCopyMembers,
  assignSource,
  copiedLiteralFields,
} from './write-assign-members.ts';
import { declaringOf, type Given, type Keys, memberName } from './write-declarations.ts';
import { isIterationSite } from './write-generator-iteration.ts';
import { memberPatternTargets } from './write-member-patterns.ts';
import { prototypeArguments } from './write-prototype-arguments.ts';
import { reflectedSetMembers } from './write-reflect-members.ts';
import { type StaticExecution, staticOwner, staticThisBody } from './write-statics.ts';
import { includesApplication } from './written-evaluation.ts';

/** A member the code assigns a value to, from its root outward: `current` of `holders.current = box`. */
export interface MemberGiven extends Given {
  readonly path: Keys;
  /** The executed assignment site, before any descriptor or pattern projection. */
  readonly writtenAt?: Node;
  /** A native own-property definition, including data properties named `__proto__`. */
  readonly defined?: true;
  /** The invocation that installs this possible member origin. */
  readonly definedAt?: Node;
  /** The native assignment that copies this possible member into its explicit receiver. */
  readonly copiedAt?: Node;
  /** Reflect.set can look up a descriptor on a different object from its receiver. */
  readonly lookup?: Expression;
  /** This copied data value is an original source getter answer. */
  readonly returned?: true;
}

/** A member assignment's lexical root, and the value it assigns to the path off that root. */
interface Giving extends MemberGiven {
  readonly root: Identifier;
}

type StaticReceiver = ClassLikeDeclaration | StaticExecution;

export type StaticSite = BinaryExpression | CallExpression;
export type StaticExecutionSite =
  | StaticSite
  | AwaitExpression
  | ForOfStatement
  | SpreadElement
  | VariableDeclaration
  | NewExpression
  | YieldExpression;

interface MemberIndex {
  readonly named: ReadonlyMap<string, readonly Giving[]>;
  readonly statics: ReadonlyMap<StaticReceiver, readonly MemberGiven[]>;
  readonly calls: readonly StaticExecutionSite[];
  /** What a global's function sets as the prototype of a root: `Object.setPrototypeOf(local, base)`. */
  readonly prototypes: ReadonlyMap<string, readonly Giving[]>;
}

const DATA_FIELDS = new Set(['configurable', 'enumerable', 'value', 'writable']);
const DEFINITION_ARGUMENTS = { singular: 3, plural: 2 } as const;
const SINGULAR_DEFINITIONS = new Set(['Object.defineProperty', 'Reflect.defineProperty']);
const DEFINITIONS = new Set([...SINGULAR_DEFINITIONS, 'Object.defineProperties']);

/** Direct literal data definitions change only a proven fresh receiver's own shell. */
export function definesOwnData(node: Node): boolean {
  if (!isCallExpression(node)) return false;
  const native = globalPathOf(unwrapped(node.expression))?.join('.');
  const singular = native === 'Object.defineProperty' || native === 'Reflect.defineProperty';
  if (!singular && native !== 'Object.defineProperties') return false;
  const expected = singular ? DEFINITION_ARGUMENTS.singular : DEFINITION_ARGUMENTS.plural;
  if (
    node.arguments.length !== expected ||
    node.arguments.some((given) => isSpreadElement(given) || includesApplication(given))
  )
    return false;
  const descriptor = node.arguments[singular ? 2 : 1];
  const key = node.arguments[1];
  if (
    descriptor === undefined ||
    (singular && (key === undefined || definedKey(key) === undefined))
  )
    return false;
  return singular ? literalDataDescriptor(descriptor) : literalDataMap(descriptor);
}

/** Unknown fields, accessors, spreads and custom prototypes establish no data-only descriptor. */
function literalDataDescriptor(value: Expression): boolean {
  const literal = unwrapped(value);
  if (!isObjectLiteralExpression(literal)) return false;
  let data = false;
  for (const property of literal.properties) {
    if (
      !isPropertyAssignment(property) &&
      (!isShorthandPropertyAssignment(property) || !isIdentifier(property.name))
    )
      return false;
    const name = memberName(property.name);
    if (name === undefined || !DATA_FIELDS.has(name)) return false;
    data ||= name === 'value' || name === 'writable';
  }
  return data;
}

/** Only literal own entries supply literal data descriptors, without evaluating map getters. */
function literalDataMap(value: Expression): boolean {
  const literal = unwrapped(value);
  return (
    isObjectLiteralExpression(literal) &&
    literal.properties.every((property) => {
      if (!isPropertyAssignment(property)) return false;
      const name = memberName(property.name);
      return (
        name !== undefined && name !== '__proto__' && literalDataDescriptor(property.initializer)
      );
    })
  );
}

/** Each file's member assignments, indexed once by lexical spelling or static receiver. */
const MEMBERS = new WeakMap<SourceFile, MemberIndex>();

function staticRoot(at: Expression): StaticReceiver | undefined {
  if (at.kind === SyntaxKind.SuperKeyword) return staticOwner(at);
  if (at.kind !== SyntaxKind.ThisKeyword) return undefined;
  const method = staticThisBody(at);
  if (method === undefined) return staticOwner(at);
  if (!framedPossibleBranch(at)) return undefined;
  const scope = executionOwner(at);
  if (isArrowFunction(scope)) return scope;
  return scope === method ? method : undefined;
}

/** The local receiver a whole immutable lexical alias names. */
function receiverRoot(name: Identifier): Identifier {
  const seen = new Set<Node>();
  let current = name;
  for (;;) {
    const variable = declaringOf(current)?.variable;
    if (
      variable === undefined ||
      !isVariableDeclaration(variable) ||
      !isIdentifier(variable.name) ||
      variable.initializer === undefined ||
      !isVariableDeclarationList(variable.parent) ||
      !/^const\b/u.test(variable.parent.getText(variable.getSourceFile())) ||
      seen.has(variable)
    ) {
      return current;
    }
    seen.add(variable);
    const initial = unwrapped(variable.initializer);
    if (!isIdentifier(initial) || bindingOf(initial) === undefined) return current;
    current = initial;
  }
}

/** What a member target reads off its lexical root, none of a call's answer. */
function memberOf(
  value: Expression,
  installed: Keys = [],
): { readonly root: Identifier | StaticReceiver; readonly path: Keys } | undefined {
  const path: (string | undefined)[] = [...installed];
  let at = unwrapped(value);
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    path.unshift(isPropertyAccessExpression(at) ? at.name.text : literalName(at));
    at = unwrapped(at.expression);
  }
  const root = isIdentifier(at) ? receiverRoot(at) : staticRoot(at);
  return root !== undefined && path.length > 0 ? { root, path } : undefined;
}

/** Whether an operator may assign its right-hand value. */
function givesValue(kind: SyntaxKind): boolean {
  return [
    SyntaxKind.AmpersandAmpersandEqualsToken,
    SyntaxKind.BarBarEqualsToken,
    SyntaxKind.EqualsToken,
    SyntaxKind.QuestionQuestionEqualsToken,
  ].includes(kind);
}

function isStaticWorkSite(node: Node): node is StaticExecutionSite {
  return isBinaryExpression(node)
    ? givesValue(node.operatorToken.kind) && !assignmentPatternDefault(node)
    : isIterationSite(node);
}

/** The server-visible member assignments in a file, grouped by root, read once. */
function membersIn(sourceFile: SourceFile): MemberIndex {
  let members = MEMBERS.get(sourceFile);
  if (members === undefined) {
    const found = new Map<string, Giving[]>();
    const statics = new Map<StaticReceiver, MemberGiven[]>();
    const prototypes = new Map<string, Giving[]>();
    const calls: StaticExecutionSite[] = [];
    const skips = browserOnlyIn(sourceFile);
    const visit = (node: Node): void => {
      if (skips(node)) return;
      if (isStaticWorkSite(node)) calls.push(node);
      recordDefinedMembers(node, found, statics);
      const set = isCallExpression(node) ? prototypeSet(node) : undefined;
      if (set !== undefined)
        prototypes.set(set.root.text, [...(prototypes.get(set.root.text) ?? []), set]);
      recordMemberAssignments(node, found, statics);
      node.forEachChild(visit);
    };
    sourceFile.forEachChild(visit);
    members = { named: found, prototypes, statics, calls };
    MEMBERS.set(sourceFile, members);
  }
  return members;
}

function recordMemberAssignments(
  node: Node,
  named: Map<string, Giving[]>,
  statics: Map<StaticReceiver, MemberGiven[]>,
): void {
  if (
    !isBinaryExpression(node) ||
    !givesValue(node.operatorToken.kind) ||
    assignmentPatternDefault(node)
  )
    return;
  for (const { target, values } of memberPatternTargets(node.left, node.right)) {
    const member = memberOf(target);
    if (member === undefined) continue;
    const { root, path } = member;
    if (isIdentifier(root)) {
      const given = named.get(root.text) ?? [];
      given.push(...values.map((value) => ({ ...value, path, root, writtenAt: node })));
      named.set(root.text, given);
      continue;
    }
    const given = statics.get(root) ?? [];
    given.push(...values.map((value) => ({ ...value, writtenAt: node, path })));
    statics.set(root, given);
  }
}

/** A native data definition's selected receiver and descriptor value source. */
interface DefinedMember extends MemberGiven {
  readonly root: Identifier | StaticReceiver;
}

/** Data descriptors add possible origins beside every existing assignment, never replacing one. */
function recordDefinedMembers(
  node: Node,
  named: Map<string, Giving[]>,
  statics: Map<StaticReceiver, MemberGiven[]>,
): void {
  if (!isCallExpression(node)) return;
  const groups = [definedMembers(node), copiedMembers(node), reflectedMembers(node)];
  for (const members of groups) {
    for (const member of members) {
      const given = { ...member, definedAt: node };
      const { root } = given;
      if (isIdentifier(root)) {
        named.set(root.text, [...(named.get(root.text) ?? []), { ...given, root }]);
      } else {
        statics.set(root, [...(statics.get(root) ?? []), given]);
      }
    }
  }
}

/** Copied data keeps ordinary Set semantics, including a possible prototype-named assignment. */
function copiedMembers(call: CallExpression): readonly DefinedMember[] {
  const named = assignedCopyMembers(call).flatMap(({ target, key, value, returned }) => {
    const member = memberOf(target, [key]);
    return member === undefined
      ? []
      : [
          {
            ...member,
            value,
            keys: [],
            copiedAt: call,
            ...(returned === true && { returned: true as const }),
          },
        ];
  });
  return [...named, ...copiedUnreadMembers(call)];
}

/**
 * A source the compile reads no literal of (an import, a formal, another call's answer, a spread of
 * one in a literal) may hold any own field, and assign copies each of them to the target: the
 * target's member of any name holds the source's member of that name, as a spread of the source
 * holds it, so a write through the target's member is a write of the source's. The value of a field
 * a literal gives a computed key is one value that may sit under any name.
 */
function copiedUnreadMembers(call: CallExpression): readonly DefinedMember[] {
  const [target, ...sources] = assignArguments(call) ?? [];
  const member = target === undefined ? undefined : memberOf(target, [undefined]);
  if (member === undefined) return [];
  return sources.flatMap((source) => {
    const values = copiedLiteralFields(source, assignSource).get(undefined)?.values ?? [];
    return values.map(({ value, returned, unread }): DefinedMember => {
      return {
        ...member,
        value,
        keys: unread === true ? [undefined] : [],
        copiedAt: call,
        ...(returned === true && { returned: true as const }),
      };
    });
  });
}

/** Reflected data keeps ordinary Set semantics on the actual supplied receiver. */
function reflectedMembers(call: CallExpression): readonly DefinedMember[] {
  return reflectedSetMembers(call).flatMap(({ target, lookup, key, value }) => {
    const member = memberOf(target, [key]);
    return member === undefined
      ? []
      : [{ ...member, value, keys: [], copiedAt: call, ...(target !== lookup && { lookup }) }];
  });
}

interface MemberDefinition {
  readonly receiver: Expression;
  readonly key: string | undefined;
  readonly descriptor: Expression;
  readonly descriptorPath: readonly string[];
}

const DESCRIPTOR_VALUE = ['value'] as const;
const POSSIBLE_VALUES = [ANY_FIELD, ...DESCRIPTOR_VALUE] as const;

/** Source-known native definitions leave the receiver and descriptor available to each reader. */
export function nativeMemberDefinitions(call: CallExpression): readonly MemberDefinition[] {
  const selected = definitionArguments(call);
  if (selected === undefined) return [];
  const [receiver, key, descriptor] = selected.args;
  if (
    receiver === undefined ||
    key === undefined ||
    isSpreadElement(receiver) ||
    isSpreadElement(key)
  )
    return [];
  if (selected.singular) {
    if (descriptor === undefined || isSpreadElement(descriptor)) return [];
    return [{ receiver, key: definedKey(key), descriptor, descriptorPath: DESCRIPTOR_VALUE }];
  }
  const fields = copiedLiteralFields(key, (source) => framedQuietSource(source, true));
  return [...fields].flatMap(([name, field]) => {
    return field.values.map(({ value, unread }) => {
      return {
        receiver,
        key: name,
        descriptor: value,
        descriptorPath: unread === true ? POSSIBLE_VALUES : DESCRIPTOR_VALUE,
      };
    });
  });
}

/** Definition values use the member index's unknown path key in place of the framed sentinel. */
function definedMembers(call: CallExpression): readonly DefinedMember[] {
  return nativeMemberDefinitions(call).flatMap(({ receiver, key, descriptor, descriptorPath }) => {
    const target = memberOf(receiver, [key]);
    if (target === undefined) return [];
    const keys = descriptorPath.map((part) => (part === ANY_FIELD ? undefined : part));
    return [{ ...target, defined: true, value: descriptor, keys }];
  });
}

/** Fixed native wrapper arguments add data origins without proving a fresh receiver or caller. */
function definitionArguments(
  call: CallExpression,
): { readonly singular: boolean; readonly args: readonly Expression[] } | undefined {
  const native = framedNativeArguments(call, DEFINITIONS);
  if (native !== undefined && !native.constructed && native.args !== undefined) {
    const singular = framedNativeConstructor(native.target, SINGULAR_DEFINITIONS);
    const limit = singular ? DEFINITION_ARGUMENTS.singular : DEFINITION_ARGUMENTS.plural;
    const args = definitionPrefix(call, native.args, limit);
    return args === undefined ? undefined : { singular, args };
  }
  const bound = boundCallOf(call);
  if (bound === undefined || !framedNativeConstructor(bound.source, DEFINITIONS)) return undefined;
  const singular = framedNativeConstructor(bound.source, SINGULAR_DEFINITIONS);
  const limit = singular ? DEFINITION_ARGUMENTS.singular : DEFINITION_ARGUMENTS.plural;
  const captured = definitionPrefix(bound.binding, bound.binding.arguments, limit + 1);
  if (captured === undefined) return undefined;
  const prefix = captured.slice(1);
  if (prefix.length >= limit) return { singular, args: prefix };
  const supplied = definitionPrefix(call, call.arguments, limit - prefix.length);
  return supplied === undefined ? undefined : { singular, args: [...prefix, ...supplied] };
}

/** Each tuple is expanded where it is captured or invoked, before native positions are combined. */
function definitionPrefix(
  call: CallExpression,
  given: readonly Expression[],
  limit: number,
): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, given, limit);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/** Literal property keys stay exact; an unread computed key remains a possible member. */
function definedKey(value: Expression): string | undefined {
  const key = descriptorMap(value);
  if (isStringLiteral(key) || isNoSubstitutionTemplateLiteral(key)) return key.text;
  return isNumericLiteral(key) ? String(Number(key.text)) : undefined;
}

/** Whole constant aliases select a written descriptor map without following calls or accessors. */
function descriptorMap(value: Expression): Expression {
  const seen = new Set<Node>();
  let current = unwrapped(value);
  while (isIdentifier(current) && !seen.has(current)) {
    seen.add(current);
    const variable = declaringOf(current)?.variable;
    if (
      variable === undefined ||
      !isVariableDeclaration(variable) ||
      !isIdentifier(variable.name) ||
      variable.initializer === undefined ||
      !isVariableDeclarationList(variable.parent) ||
      !/^const\b/u.test(variable.parent.getText(variable.getSourceFile()))
    )
      return current;
    current = unwrapped(variable.initializer);
  }
  return current;
}

/** What `call` sets as the prototype of a lexical root: `Object.setPrototypeOf(local, base)`. */
function prototypeSet(call: CallExpression): Giving | undefined {
  const given = prototypeArguments(call);
  if (given === undefined) return undefined;
  const [target, value] = given;
  const at = target === undefined || isSpreadElement(target) ? undefined : unwrapped(target);
  if (value === undefined || at === undefined || !isIdentifier(at) || isSpreadElement(value))
    return;
  return { keys: [], path: [], root: receiverRoot(at), value };
}

/**
 * The prototypes the code gives what `name` names after it is declared, respecting lexical shadows:
 * `Object.setPrototypeOf(name, base)`, `Reflect.setPrototypeOf(name, base)`, `name.__proto__ = base`.
 */
export function prototypesGiven(name: Identifier, beforeCopy?: Node): readonly MemberGiven[] {
  const receiver = receiverRoot(name);
  const binding = bindingOf(receiver);
  if (binding === undefined) return [];
  const index = membersIn(receiver.getSourceFile());
  const assigned = (index.named.get(receiver.text) ?? []).filter(
    ({ defined, path }) => !defined && path.length === 1 && path[0] === '__proto__',
  );
  return [...(index.prototypes.get(receiver.text) ?? []), ...assigned].filter(
    ({ root, copiedAt }) =>
      bindingOf(root) === binding && (beforeCopy === undefined || copiedAt !== beforeCopy),
  );
}

/** The declaration a lexical name names; imports and globals have no local receiver. */
function bindingOf(name: Identifier): Node | undefined {
  const declared = declaringOf(name);
  return declared?.variable ?? declared?.own ?? declared?.namespaces?.[0];
}

/** Values assigned to members of the receiver `name` names, respecting lexical shadows. */
export function membersGiven(name: Identifier, beforeCopy?: Node): readonly MemberGiven[] {
  const receiver = receiverRoot(name);
  const binding = bindingOf(receiver);
  return binding === undefined
    ? []
    : (membersIn(receiver.getSourceFile()).named.get(receiver.text) ?? []).filter(
        ({ root, copiedAt }) =>
          bindingOf(root) === binding && (beforeCopy === undefined || copiedAt !== beforeCopy),
      );
}

/**
 * Values the code of its own module assigns to members of what `name`, an import, names —
 * `helpers.run = …` of `import { helpers } from …` — which `membersGiven` reads of bindings a
 * module declares alone.
 */
export function importedMembersGiven(name: Identifier): readonly MemberGiven[] {
  const imported = declaringOf(name)?.imported;
  if (imported === undefined) return [];
  return (membersIn(name.getSourceFile()).named.get(name.text) ?? []).filter(
    ({ root }) => declaringOf(root)?.imported === imported,
  );
}

/** Values a class static block assigns through its own this or super receiver. */
export function staticMembersGiven(
  owner: ClassLikeDeclaration,
  beforeCopy?: Node,
): readonly MemberGiven[] {
  const members = membersIn(owner.getSourceFile()).statics.get(owner) ?? [];
  return beforeCopy === undefined
    ? members
    : members.filter(({ copiedAt }) => copiedAt !== beforeCopy);
}

/** Source calls and the receiver-relative method writes available to those calls. */
export function staticMethodWrites(file: SourceFile): {
  readonly calls: readonly StaticExecutionSite[];
  readonly methods: ReadonlyMap<StaticExecution, readonly MemberGiven[]>;
} {
  const { calls, statics } = membersIn(file);
  const methods = new Map<StaticExecution, readonly MemberGiven[]>();
  for (const [owner, writes] of statics)
    if (isMethodDeclaration(owner) || isSetAccessorDeclaration(owner) || isArrowFunction(owner))
      methods.set(owner, writes);
  return { calls, methods };
}

/** The keys left after a member assignment's target is selected by `path`, none where it differs. */
export function afterMember(
  path: readonly string[],
  assigned: Keys,
): readonly string[] | undefined {
  for (const [index, key] of assigned.entries()) {
    const wanted = path[index];
    if (wanted !== undefined && key !== undefined && wanted !== key) {
      return undefined;
    }
  }
  return path.slice(assigned.length);
}
