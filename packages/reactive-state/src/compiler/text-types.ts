import {
  type BindingElement,
  type BindingName,
  type Expression,
  type Identifier,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isEnumDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isIdentifier,
  type InterfaceDeclaration,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isLiteralTypeNode,
  isModuleBlock,
  isObjectBindingPattern,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertySignatureDeclaration,
  isSourceFile,
  isTemplateLiteralTypeNode,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeOfExpression,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVoidExpression,
  type Node,
  type PropertyName,
  type Statement,
  SyntaxKind,
  type TypeAliasDeclaration,
  type TypeNode,
  type TypeParameterDeclaration,
  isAsExpression,
  isTypeAssertion,
  isSpreadElement,
  type ParameterDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { constantOf, declaredOf, ownConstant, parameterOf, readsOf } from './declared-names.ts';
import { branchValues } from './kept-members.ts';
import { standing, writesInto } from './primitive-writes.ts';
import { callsByName, holderKept, memberGiven } from './text-holders.ts';
import { putsTextAlone } from './text-puts.ts';
import { assignedTo } from './write-declarations.ts';
import { keyName, memberName } from './write-member-names.ts';

/**
 * What the types the code writes, and the constants it gives text, show of a value a method of text
 * is handed (`hooked-answers.ts`): whether it holds text alone — `string`, a literal's or a
 * template's type, a union of them, with `undefined` or `null` too, an intersection of one with
 * what a type writes beside it, a brand, an alias of one the module writes — of a name, of a member
 * a pattern takes apart or a member read of it, by what its type's literal, an intersection, or an
 * interface the module declares — of its bases the module declares too — writes of the member,
 * where the module puts nothing at a member of the name that may not be text (`text-puts.ts`) and
 * keeps the holders along the members to itself (`text-holders.ts`); of a parameter, of a function
 * the code calls by its name alone, whose calls the language's types check (`callsByName`); or of a
 * member of a `const`'s literal the code gives text and changes nowhere, along each member read.
 */

/** What the code writes of text as it is: a literal, a template. */
const TEXT: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TemplateExpression,
]);

/** What the code writes of a primitive as it is: text, a number, a truth value, `null`. */
const PRIMITIVE: ReadonlySet<SyntaxKind> = new Set([
  ...TEXT,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.TrueKeyword,
]);

/** The language's functions that answer text, or of `JSON.stringify` nothing, of what they are handed. */
export const TEXT_FUNCTIONS: ReadonlySet<string> = new Set([
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'JSON.stringify',
  'String',
]);

/** The operators whose answer is what they are handed, not a primitive they make: `=`, `,`. */
const OPAQUE: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.CommaToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** Whether `statement` declares a type of the name `name`: an alias, a class, an interface, an enum. */
function typeNamed(statement: Statement, name: string): boolean {
  return (
    (isTypeAliasDeclaration(statement) ||
      isClassDeclaration(statement) ||
      isInterfaceDeclaration(statement) ||
      isEnumDeclaration(statement)) &&
    statement.name?.text === name
  );
}

/**
 * The statements that declare the type the name `name` reads where it is written: of the nearest
 * scope around it that declares one; none past a function or a type of a type parameter of the name.
 */
function typesNamed(name: Identifier): readonly Statement[] | undefined {
  for (let at: Node = name.parent; ; at = at.parent) {
    const { typeParameters } = at as {
      readonly typeParameters?: readonly TypeParameterDeclaration[];
    };
    if (typeParameters?.some((each) => each.name.text === name.text) === true) {
      return undefined;
    }
    const statements =
      isBlock(at) || isSourceFile(at) || isModuleBlock(at) ? at.statements : undefined;
    const declared = statements?.filter((each) => typeNamed(each, name.text)) ?? [];
    if (declared.length > 0) {
      return declared;
    }
    if (isSourceFile(at)) {
      return undefined;
    }
  }
}

/**
 * The alias of a type the name `name` reads where it is written (`typesNamed`), of no type
 * parameters; none where the nearest type of the name is a class, an interface or an enum.
 */
function aliasOf(name: Identifier): TypeAliasDeclaration | undefined {
  const [declared] = typesNamed(name) ?? [];
  return declared !== undefined &&
    isTypeAliasDeclaration(declared) &&
    declared.typeParameters === undefined
    ? declared
    : undefined;
}

/** The name a member of a type's literal or an interface writes: none of a signature of no name. */
function signatureName(member: Node): string | undefined {
  const { name } = member as { readonly name?: PropertyName };
  return name === undefined ? undefined : memberName(name);
}

/** The bases an interface's declaration extends, by name; `undefined` of one of another form. */
function basesOf(declaration: InterfaceDeclaration): readonly Identifier[] | undefined {
  const bases: Identifier[] = [];
  const clauses = declaration.heritageClauses;
  if (clauses === undefined) {
    return bases;
  }
  for (const clause of clauses) {
    for (const base of clause.types) {
      if (
        !isExpressionWithTypeArguments(base) ||
        !isIdentifier(base.expression) ||
        base.typeArguments !== undefined
      ) {
        return undefined;
      }
      bases.push(base.expression);
    }
  }
  return bases;
}

/**
 * What an interface of the name `name` reads where it is written (`typesNamed`) writes of its member
 * `key` — each declaration of the name, which the language merges, of no type parameters: of a
 * member of its own, a property's type; of none, what a base it extends writes, an interface the
 * module declares too, in turn; none of another base, of a member that is no property, nor of
 * another type.
 */
function interfaceMember(name: Identifier, key: string, seen: Set<Node>): TypeNode | undefined {
  const declared = typesNamed(name) ?? [];
  const bases: Identifier[] = [];
  for (const each of declared) {
    if (!isInterfaceDeclaration(each) || each.typeParameters !== undefined || seen.has(each)) {
      return undefined;
    }
    seen.add(each);
    const own = each.members.find((member) => signatureName(member) === key);
    if (own !== undefined) {
      return isPropertySignatureDeclaration(own) ? own.type : undefined;
    }
    const extended = basesOf(each);
    if (extended === undefined) {
      return undefined;
    }
    bases.push(...extended);
  }
  for (const base of bases) {
    const found = interfaceMember(base, key, seen);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** The types `type` is made of, a union's or what parentheses hold; none of another type. */
function typesWithin(type: TypeNode): readonly TypeNode[] | undefined {
  if (isUnionTypeNode(type)) {
    return type.types;
  }
  return isParenthesizedTypeNode(type) ? [type.type] : undefined;
}

/** The alias of a type `type` names (`aliasOf`); none of another type. */
function aliasNamed(type: TypeNode): TypeAliasDeclaration | undefined {
  return isTypeReferenceNode(type) &&
    isIdentifier(type.typeName) &&
    type.typeArguments === undefined
    ? aliasOf(type.typeName)
    : undefined;
}

/**
 * Whether `type` is of text alone as it is written — `string`, a literal's, a template's — or of
 * nothing, `undefined` or `null`, which a method of text reads no hook of.
 */
function textLeaf(type: TypeNode): boolean {
  return (
    type.kind === SyntaxKind.StringKeyword ||
    type.kind === SyntaxKind.UndefinedKeyword ||
    isLiteralTypeNode(type) ||
    isTemplateLiteralTypeNode(type)
  );
}

/**
 * Whether `type`, written of a parameter or a variable, holds text alone: `string`, a literal's, a
 * template's, a union of them — with `undefined` or `null` too — an intersection of one with what a
 * type writes beside it, `string & { brand }`, an alias of one the module writes.
 */
export function textTyped(type: TypeNode | undefined): boolean {
  if (type === undefined) {
    return false;
  }
  const aliases = new Set<TypeAliasDeclaration>();
  const pending: TypeNode[] = [type];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    // Text and what a type writes beside it, a brand: text alone, as the language makes it.
    if (isIntersectionTypeNode(each)) {
      if (!each.types.some((part) => textTyped(part))) {
        return false;
      }
      continue;
    }
    const within = typesWithin(each);
    const alias = within === undefined ? aliasNamed(each) : undefined;
    if (within === undefined && alias === undefined && !textLeaf(each)) {
      return false;
    }
    pending.push(...(within ?? []));
    // An alias read already is read once: of a cycle, none holds text alone but those around it.
    if (alias !== undefined && !aliases.has(alias)) {
      aliases.add(alias);
      pending.push(alias.type);
    }
  }
  return true;
}

/**
 * The type `type` — a type's literal, an interface the module declares (`interfaceMember`), an
 * intersection of either, or an alias of one — writes of its member `key`: of an intersection, the
 * text one of them writes, which the language's intersection of them is; none of another type.
 */
function memberTypeOf(type: TypeNode | undefined, key: string | undefined): TypeNode | undefined {
  let literal = type === undefined ? undefined : (aliasNamed(type)?.type ?? type);
  while (literal !== undefined && isParenthesizedTypeNode(literal)) {
    literal = literal.type;
  }
  if (literal === undefined || key === undefined) {
    return undefined;
  }
  if (isIntersectionTypeNode(literal)) {
    const found = literal.types.flatMap((each) => memberTypeOf(each, key) ?? []);
    return found.find((each) => textTyped(each)) ?? found[0];
  }
  if (isTypeReferenceNode(literal)) {
    return isIdentifier(literal.typeName) && literal.typeArguments === undefined
      ? interfaceMember(literal.typeName, key, new Set())
      : undefined;
  }
  const member = isTypeLiteralNode(literal)
    ? literal.members.find((each) => signatureName(each) === key)
    : undefined;
  return member !== undefined && isPropertySignatureDeclaration(member) ? member.type : undefined;
}

/** The key an element of an object's pattern takes its value by: its member's name, or its own; none of a rest. */
function takenKey(element: BindingElement): string | undefined {
  if (element.dotDotDotToken !== undefined) {
    return undefined;
  }
  if (element.propertyName !== undefined) {
    return memberName(element.propertyName);
  }
  return element.name !== undefined && isIdentifier(element.name) ? element.name.text : undefined;
}

/**
 * The type the code writes of `name`, a name `pattern` binds, where `type` is the pattern's: its
 * own, or of an object's pattern, the type its type's literal writes of the member it takes.
 */
function typeWithin(
  pattern: BindingName | undefined,
  type: TypeNode | undefined,
  name: string,
): TypeNode | undefined {
  if (pattern === undefined || type === undefined) {
    return undefined;
  }
  if (isIdentifier(pattern)) {
    return pattern.text === name ? type : undefined;
  }
  if (!isObjectBindingPattern(pattern)) {
    return undefined;
  }
  for (const element of pattern.elements) {
    const found = typeWithin(element.name, memberTypeOf(type, takenKey(element)), name);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** The type the code writes of `name` where a parameter binds it (`parameterOf`), of a pattern too. */
function parameterType(name: Identifier): TypeNode | undefined {
  const parameter = parameterOf(name);
  return parameter === undefined
    ? undefined
    : typeWithin(parameter.name, parameter.type, name.text);
}

/** The types that say nothing of a value. */
const UNCHECKED: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AnyKeyword,
  SyntaxKind.UnknownKeyword,
]);

/** `at`, past its parentheses. */
function bare(at: Expression): Expression {
  let each = at;
  while (isParenthesizedExpression(each)) {
    each = each.expression;
  }
  return each;
}

/** Whether `at` asserts a type of what it holds. */
function isAssertion(at: Expression): boolean {
  return isAsExpression(at) || isTypeAssertion(at);
}

/** Whether the code writes `at`, a name, as of any type: of none, `unknown`, `any`. */
function typedAnyhow(at: Identifier): boolean {
  const declared = declaredOf(at);
  const type =
    declared === undefined || isFunctionDeclaration(declared) ? parameterType(at) : declared.type;
  return type === undefined || UNCHECKED.has(type.kind);
}

/**
 * Whether `given` holds, wherever within it, what the code asserts past a type: an assertion of an
 * assertion, `pattern as unknown as string`; one of `any` or `unknown`, or of a name of any type,
 * `pattern as string`, none of which the language's types check. `user.id as Id`, of a brand, they
 * do.
 */
function assertsText(given: Expression): boolean {
  let asserted = false;
  const visit = (node: Node): void => {
    if (isAsExpression(node) || isTypeAssertion(node)) {
      const within = bare(node.expression);
      asserted ||=
        isAssertion(within) ||
        UNCHECKED.has(node.type.kind) ||
        (isIdentifier(within) && typedAnyhow(within));
    }
    node.forEachChild(visit);
  };
  visit(given);
  return asserted;
}

/**
 * What of `given`, what a call hands, may fill `place`: what stands there, or from the first spread
 * at or before it on, what it spreads and whatever follows, as a spread fills any number of places.
 */
function fillingOf(given: readonly Expression[], place: number): readonly Expression[] {
  const spread = given.findIndex((each) => isSpreadElement(each));
  return spread === -1 || spread > place ? given.slice(place, place + 1) : given.slice(spread);
}

/** The element of `parameter`'s pattern that takes `name` off what it is handed, at its top. */
function elementOf(parameter: ParameterDeclaration, name: Identifier): BindingElement | undefined {
  const pattern = parameter.name;
  return isObjectBindingPattern(pattern)
    ? pattern.elements.find(
        (each) =>
          each.name !== undefined && isIdentifier(each.name) && each.name.text === name.text,
      )
    : undefined;
}

/**
 * What the parameter `name` binds may be given: its default, what each call the code shows hands it
 * (`fillingOf`) — of a name a pattern takes, by its key (`elementOf`), where a call writes the
 * member, and otherwise what the pattern takes it off — and what the code assigns it; none of
 * another.
 */
export function argumentsOf(name: Identifier): readonly Expression[] {
  const parameter = parameterOf(name);
  if (parameter === undefined) {
    return [];
  }
  const { parameters = [] } = parameter.parent as {
    readonly parameters?: readonly ParameterDeclaration[];
  };
  const place = parameters
    .filter((each) => !(isIdentifier(each.name) && each.name.text === 'this'))
    .indexOf(parameter);
  const calls = callsByName(parameter.parent) ?? [];
  const element = elementOf(parameter, name);
  const key = element === undefined ? undefined : memberName(element.propertyName ?? name);
  const taken = (given: Expression): Expression => memberGiven(given, key) ?? given;
  return [
    ...[parameter.initializer, element?.initializer].filter((each) => each !== undefined),
    ...calls.flatMap((call) => fillingOf(call.arguments, place).map((each) => taken(each))),
    ...assignedTo(parameter, name).map(({ value }) => value),
  ];
}

/**
 * Whether a name a parameter binds (`name`) is typed as text alone, and nothing the code shows it
 * given (`argumentsOf`) is a spread, which names no value here, or what it asserts past a type
 * (`assertsText`). Of a function another module may call, the language's types check its calls, as
 * far as the code here can tell.
 */
function parameterTyped(name: Identifier): boolean {
  return (
    textTyped(parameterType(name)) &&
    argumentsOf(name).every((each) => !isSpreadElement(each) && !assertsText(each))
  );
}

/**
 * Whether a name a parameter binds (`name`) holds text alone: typed so (`textTyped`), of a function
 * the code calls by its name alone (`callsByName`), whose calls the language's types check against
 * the parameter as it is written — but where one hands it what the code asserts of no text
 * (`parameterTyped`), which they do not; of a method, a function handed on, another a type that writes
 * the parameter otherwise may take, `{ words(text: unknown): … }`, and call with anything.
 */
export function parameterText(name: Identifier): boolean {
  const parameter = parameterOf(name);
  return (
    parameter !== undefined && callsByName(parameter.parent) !== undefined && parameterTyped(name)
  );
}

/** The name a chain of member reads starts at, and the keys it reads off it in turn; none of another. */
function chainOf(
  at: Expression,
): { readonly root: Identifier; readonly keys: readonly (string | undefined)[] } | undefined {
  const keys: (string | undefined)[] = [];
  let each = unwrapped(at);
  while (isPropertyAccessExpression(each) || isElementAccessExpression(each)) {
    keys.unshift(
      isPropertyAccessExpression(each) ? each.name.text : keyName(each.argumentExpression),
    );
    each = unwrapped(each.expression);
  }
  return isIdentifier(each) && keys.length > 0 ? { keys, root: each } : undefined;
}

/**
 * Whether `value`, what the code puts at a member, may be text alone — or a primitive, which holds
 * no hook — as the code writes it, of each branch of a condition: a literal, a template, what
 * `String` and its kin answer (`TEXT_FUNCTIONS`), what an operator answers but an assignment's or a
 * comma's, `undefined`, a name typed so (`textTyped`, of a parameter `parameterText`) or a `const`
 * given one; none of a member read, nor of anything else.
 */
function textValue(value: Expression, seen = new Set<Node>()): boolean {
  return branchValues(value).every((at) => {
    if (PRIMITIVE.has(at.kind) || isPrefixUnaryExpression(at) || isTypeOfExpression(at)) {
      return true;
    }
    if (isVoidExpression(at) || globalPathOf(at)?.join('.') === 'undefined') {
      return true;
    }
    if (isBinaryExpression(at)) {
      return !OPAQUE.has(at.operatorToken.kind);
    }
    if (isCallExpression(at)) {
      return TEXT_FUNCTIONS.has(globalPathOf(unwrapped(at.expression))?.join('.') ?? '');
    }
    if (!isIdentifier(at) || seen.has(at)) {
      return false;
    }
    seen.add(at);
    const declared = declaredOf(at);
    if (declared === undefined) {
      return parameterText(at);
    }
    if (isFunctionDeclaration(declared)) {
      return false;
    }
    const initial = declared.initializer;
    return (
      textTyped(declared.type) ||
      (initial !== undefined && constantOf(declared) && textValue(initial, seen))
    );
  });
}

/**
 * Whether the member `at` reads, a chain of members of a name, holds text alone (see above): of a
 * name the code types — a parameter, a variable — by what its type writes of each member, where the
 * module puts nothing at a member of the last name that may not be text (`putsTextAlone`), which an
 * alias the code types otherwise may put, and keeps the holders along the members to itself
 * (`holderKept`); or of a `const` of the module's own each read of which changes nothing it holds
 * (`constReadKept`), by what its literal gives each.
 */
export function memberText(at: Expression): boolean {
  const chain = chainOf(at);
  if (chain === undefined) {
    return false;
  }
  const declared = declaredOf(chain.root);
  const last = chain.keys.at(-1);
  const typed =
    declared === undefined || isFunctionDeclaration(declared)
      ? parameterType(chain.root)
      : declared.type;
  if (typed !== undefined || declared === undefined || isFunctionDeclaration(declared)) {
    return (
      textTyped(typeAlong(typed, chain.keys)) &&
      last !== undefined &&
      putsTextAlone(at, last, (value) => textValue(value)) &&
      holderKept(chain.root, chain.keys)
    );
  }
  const initial = declared.initializer;
  if (!ownConstant(declared) || readsOf(declared).some((read) => !constReadKept(read, initial))) {
    return false;
  }
  let value: Expression | undefined = declared.initializer;
  for (const key of chain.keys) {
    value = value === undefined ? undefined : memberGiven(value, key);
  }
  return value !== undefined && TEXT.has(unwrapped(value).kind);
}

/** The type `type` writes along `keys`, a member's of a member's in turn (`memberTypeOf`). */
function typeAlong(
  type: TypeNode | undefined,
  keys: readonly (string | undefined)[],
): TypeNode | undefined {
  let along = type;
  for (const key of keys) {
    along = memberTypeOf(along, key);
  }
  return along;
}

/** The key a member access reads by, as the code spells it; none of one it computes. */
function accessKey(access: Node): string | undefined {
  if (isPropertyAccessExpression(access)) {
    return access.name.text;
  }
  return isElementAccessExpression(access) ? keyName(access.argumentExpression) : undefined;
}

/**
 * Whether a read of a `const` given an object's literal (`initial`) changes nothing it holds along
 * what it reads: each member read in turn, written nowhere, down to a primitive the literal gives —
 * past which a member read changes nothing; no object of it read whole, handed on, aliased.
 */
function constReadKept(read: Identifier, initial: Expression | undefined): boolean {
  let at: Node = standing(read);
  let value = initial === undefined ? undefined : unwrapped(initial);
  while (value === undefined || !PRIMITIVE.has(value.kind)) {
    const { parent } = at;
    if (
      !(isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) ||
      parent.expression !== at
    ) {
      return false;
    }
    at = standing(parent);
    if (writesInto(at)) {
      return false;
    }
    const given = value === undefined ? undefined : memberGiven(value, accessKey(parent));
    value = given === undefined ? undefined : unwrapped(given);
  }
  return !writesInto(at);
}
