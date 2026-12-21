import {
  type Identifier,
  isArrowFunction,
  isAsExpression,
  isAssignmentOperator,
  isBinaryExpression,
  isCallExpression,
  isCallSignatureDeclaration,
  isClassDeclaration,
  isClassExpression,
  isConstructorTypeNode,
  isConstructSignatureDeclaration,
  isDeleteExpression,
  isEnumDeclaration,
  isExpression,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionTypeNode,
  isIdentifier,
  isImportClause,
  isImportEqualsDeclaration,
  isImportSpecifier,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isMappedTypeNode,
  isNamespaceImport,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isSatisfiesExpression,
  isSourceFile,
  isTypeAliasDeclaration,
  isTypeAssertion,
  isTypeLiteralNode,
  isTypeQueryNode,
  isTypeReferenceNode,
  isVariableStatement,
  isVariableDeclaration,
  type Expression,
  type ExpressionWithTypeArguments,
  type Node,
  type SourceFile,
  type TypeElement,
  type TypeNode,
  type TypeReferenceNode,
  type VariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { type Carried, globalCallee, isMember } from './closed-kept-carried.ts';
import { WRITING_FUNCTIONS } from './closed-kept-lists.ts';
import { topDeclarationOf } from './closed-kept-names.ts';
import { type KeptReading, writtenAtNode } from './closed-kept.ts';
import { isMade } from './closed-makers.ts';
import type { HolderReading } from './closed-writes-holders.ts';
import { firstIn } from './first-runs.ts';
import { rootOf, targetsOf } from './kept-code.ts';
import type { HeldFacts } from './reach-facts.ts';
import type { SharingSession } from './readings.ts';
import { isScript } from './typescript.ts';
import { insideOf } from './uses.ts';

/**
 * What a module holds a value by though it is no state as it stands, by a closed rule
 * (`SharingSession.heldIn`): of a shell's judgement alone, the first name of a script's top level —
 * a function, declared or a constant of one written in place, a class, an enum, an import, a
 * constant of what a maker answers (`closed-makers.ts`), but of the `displayName` React's own tools
 * name a component by — whose value the module's own code writes a member of, anywhere in it, as
 * the rule of the uses reads a write in place (`writtenAtNode`, `closed-kept.ts`): `fn.cache = …`,
 * `delete fn.cache`, `Object.assign(fn, …)`, `Object.defineProperty(fn, …)`, a changing method of a
 * member, `fn.list.push(…)`; or a variable of the top level whose annotation or assertion is called
 * and gives it members besides (`viewer: { (): string; last?: string }`, `(() => '') as Labeled`),
 * of the interfaces and the aliases the module declares, or of a type it does not. What a function of
 * the application's a name is handed to writes of it is no part of it: the rule follows no call. The application's database holds none.
 */

/** What the rule is told: the parses, and of Drizzle what the rule of the uses is. */
export interface HeldReading extends HolderReading, KeptReading {
  /**
   * Whether a write at `node` of `target` commits to the application's database, as the writes of
   * another module's are read (`closed-writes.ts`): `orm.delete(tasks)` writes nothing held.
   */
  readonly commits: (node: Node, target: Expression) => boolean;
}

/** The member React's tools name a component by. */
const DISPLAY_NAME = 'displayName';

/** What each module was found to hold a value by: the first name, or none; read once. */
const HELD = new WeakMap<SourceFile, { readonly name: string | undefined }>();

/**
 * Whether `declared`, a name the module's top level declares or imports, holds what the rule reads:
 * a function's — declared, or a constant's of one written in place — a class's, an enum's, an
 * import's.
 */
function isRoot(declared: Identifier): boolean {
  const { parent } = declared;
  if (isFunctionDeclaration(parent) || isClassDeclaration(parent) || isEnumDeclaration(parent)) {
    return parent.name === declared;
  }
  if (
    isImportClause(parent) ||
    isImportSpecifier(parent) ||
    isNamespaceImport(parent) ||
    isImportEqualsDeclaration(parent)
  ) {
    return true;
  }
  if (!isVariableDeclaration(parent) || parent.name !== declared) {
    return false;
  }
  const value = parent.initializer === undefined ? undefined : insideOf(parent.initializer);
  return (
    value !== undefined &&
    (isArrowFunction(value) || isFunctionExpression(value) || isClassExpression(value))
  );
}

/**
 * What `node`, a `++` or a `--`, steps: of another operator — `!Mode.Off`, `-count` — none, which
 * reads its operand.
 */
function stepped(node: Node): readonly Node[] {
  const steps =
    (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
    (node.operator === SyntaxKind.PlusPlusToken || node.operator === SyntaxKind.MinusMinusToken);
  return steps ? [node.operand] : [];
}

/**
 * What `node` writes a member of: an assignment's, `++`'s, `--`'s and `delete`'s targets that are
 * members, and what a function of the language's that writes is given first, `Object.assign(x, …)`.
 */
export function membersWritten(node: Node): readonly Node[] {
  if (isCallExpression(node)) {
    const [first] = node.arguments;
    const writes = WRITING_FUNCTIONS.has(globalCallee(node.expression) ?? '');
    return writes && first !== undefined ? [first] : [];
  }
  let targets: readonly Node[];
  if (isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
    targets = targetsOf(node.left);
  } else if (isDeleteExpression(node)) {
    targets = [node.expression];
  } else {
    targets = stepped(node);
  }
  return targets.filter((each) => isMember(isExpression(each) ? insideOf(each) : each));
}

/**
 * The enum of the module's top level a write at `node` writes a member of (`membersWritten`), by its
 * name: the rule of the uses takes no use of an enum, which it reads as no value a use keeps.
 */
function enumWritten(node: Node): string | undefined {
  for (const target of membersWritten(node)) {
    const root = rootOf(target);
    const declared = root === undefined ? undefined : topDeclarationOf(root);
    if (declared !== undefined && isEnumDeclaration(declared.parent)) {
      return declared.text;
    }
  }
  return undefined;
}

/** The interfaces and the aliases `sourceFile` declares by `name` at its top level. */
function typesNamed(sourceFile: SourceFile, name: string): readonly Node[] {
  return sourceFile.statements.filter((statement) => {
    return (
      (isInterfaceDeclaration(statement) || isTypeAliasDeclaration(statement)) &&
      statement.name.text === name
    );
  });
}

/** What a type's part is made of in turn, and whether it is a part itself: an interface, a literal. */
function innerOf(node: Node): { readonly inner: readonly Node[]; readonly part: boolean } {
  if (isIntersectionTypeNode(node)) {
    return { inner: node.types, part: false };
  }
  if (isParenthesizedTypeNode(node) || isTypeAliasDeclaration(node)) {
    return { inner: [node.type], part: false };
  }
  const bases = isInterfaceDeclaration(node)
    ? (node.heritageClauses ?? []).flatMap((clause) => clause.types)
    : [];
  return { inner: bases, part: true };
}

/**
 * What a reference to a type names of `sourceFile`: its name, the interfaces and the aliases the
 * module declares by it, and whether it names what the module does not declare, or gives arguments.
 */
function referenceOf(
  node: ExpressionWithTypeArguments | TypeReferenceNode,
  sourceFile: SourceFile,
): {
  readonly name: string | undefined;
  readonly declared: readonly Node[];
  readonly unresolved: boolean;
} {
  const named = isTypeReferenceNode(node) ? node.typeName : node.expression;
  const name = isIdentifier(named) ? named.text : undefined;
  const declared = name === undefined ? [] : typesNamed(sourceFile, name);
  const unresolved = declared.length === 0 || (node.typeArguments?.length ?? 0) > 0;
  return { declared, name, unresolved };
}

/**
 * The parts of `type`, an interface or an alias the module declares followed by its name, once
 * each; and whether it names a type the module does not declare, or one given arguments.
 */
function partsOf(
  type: TypeNode,
  sourceFile: SourceFile,
): { readonly parts: readonly Node[]; readonly unresolved: boolean } {
  const parts: Node[] = [];
  const followed = new Set<string>();
  const queue: Node[] = [type];
  let unresolved = false;
  for (let node = queue.shift(); node !== undefined; node = queue.shift()) {
    if (isTypeReferenceNode(node) || isExpressionWithTypeArguments(node)) {
      const reference = referenceOf(node, sourceFile);
      unresolved ||= reference.unresolved;
      if (reference.name !== undefined && !followed.has(reference.name)) {
        followed.add(reference.name);
        queue.push(...reference.declared);
      }
    } else {
      const { inner, part } = innerOf(node);
      queue.push(...inner);
      if (part) {
        parts.push(node);
      }
    }
  }
  return { parts, unresolved };
}

/** Whether `member` is a call's or a construction's signature. */
function isSignature(member: TypeElement): boolean {
  return isCallSignatureDeclaration(member) || isConstructSignatureDeclaration(member);
}

/**
 * Whether `type` is called — a function's type, a call's signature, a value's type (`typeof`) —
 * and has members besides, or parts the module does not declare.
 */
function calledWithMembers(type: TypeNode | undefined, sourceFile: SourceFile): boolean {
  if (type === undefined) {
    return false;
  }
  const { parts, unresolved } = partsOf(type, sourceFile);
  const members = parts.flatMap((part) =>
    isTypeLiteralNode(part) || isInterfaceDeclaration(part) ? part.members : [],
  );
  const called =
    parts.some(
      (part) => isFunctionTypeNode(part) || isConstructorTypeNode(part) || isTypeQueryNode(part),
    ) || members.some((member) => isSignature(member));
  const membered =
    members.some((member) => !isSignature(member)) || parts.some((part) => isMappedTypeNode(part));
  return called && (membered || unresolved);
}

/**
 * The type `declaration` is given: its annotation, or what its initializer asserts it is, inside
 * the parentheses around it — `((() => '') as Labeled)`.
 */
function typeOf(declaration: VariableDeclaration): TypeNode | undefined {
  const { type } = declaration;
  if (type !== undefined) {
    return type;
  }
  let initializer = declaration.initializer;
  while (initializer !== undefined && isParenthesizedExpression(initializer)) {
    initializer = initializer.expression;
  }
  return initializer !== undefined &&
    (isAsExpression(initializer) ||
      isSatisfiesExpression(initializer) ||
      isTypeAssertion(initializer))
    ? initializer.type
    : undefined;
}

/** Of a variable statement of the top level, the first name its type gives members (see above). */
function typedAt(node: Node): string | undefined {
  if (!isVariableStatement(node) || !isSourceFile(node.parent)) {
    return undefined;
  }
  for (const declaration of node.declarationList.declarations) {
    if (
      isIdentifier(declaration.name) &&
      calledWithMembers(typeOf(declaration), node.getSourceFile())
    ) {
      return declaration.name.text;
    }
  }
  return undefined;
}

/** The first name `sourceFile` holds a value by (see above), read once; none where it holds none. */
function heldNameIn(sourceFile: SourceFile, reading: HeldReading): string | undefined {
  const known = HELD.get(sourceFile);
  if (known !== undefined) {
    return known.name;
  }
  const handles = reading.handlesOf(sourceFile);
  // A component a maker answered is given its `displayName` by its module, `Button.displayName =
  // 'Button'`, as the module loads: text, which no render reads. Given each time a function is
  // called, it is what the module keeps (`closed-kept-declared.ts`).
  const isOfMade = ({ key, name, nextKey }: Carried): boolean =>
    isMade(sourceFile, name.text, reading) && (key !== DISPLAY_NAME || nextKey !== undefined);
  const isHeld = (carried: Carried): boolean => {
    const declared = topDeclarationOf(carried.name);
    const isNamed = declared !== undefined && !handles.has(carried.name.text);
    return isNamed && (isRoot(declared) || isOfMade(carried));
  };
  const name = firstIn(
    [sourceFile],
    (node) => {
      // A commit to the application's database, `orm.delete(tasks)`, writes nothing held; a name
      // given again itself, `[fn, box.n] = …` of `fn`, writes nothing into its value.
      const asks = (carried: Carried): boolean =>
        carried.given !== true && isHeld(carried) && !reading.commits(node, carried.name);
      const written = writtenAtNode(node, { ...reading, asks });
      return typedAt(node) ?? enumWritten(node) ?? written?.name.text;
    },
    () => false,
  );
  HELD.set(sourceFile, { name });
  return name;
}

/** The first name a script of `files` holds a value by (see above), with its file. */
function heldAmong(files: Iterable<string>, reading: HeldReading): HeldFacts['held'] {
  for (const file of files) {
    const name = isScript(file) ? heldNameIn(reading.parse(file), reading) : undefined;
    if (name !== undefined) {
      return { file, name };
    }
  }
  return undefined;
}

/**
 * The closed rule's answer of the first name a script of `files` holds a value by (see above), with
 * its file: of a shell's judgement alone, none of another.
 */
export function closedHeld(reading: HeldReading): SharingSession['heldIn'] {
  return (files, _application, shell) => (shell ? heldAmong(files, reading) : undefined);
}
