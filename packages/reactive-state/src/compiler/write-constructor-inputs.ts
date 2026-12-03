import {
  type BindingElement,
  type CallExpression,
  type Expression,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isCallExpression,
  isComputedPropertyName,
  isIdentifier,
  isNewExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type ObjectBindingPattern,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  type VariableDeclaration,
} from 'typescript/ast';

import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { framedAppliedPrefix, framedArgumentPrefix } from './framed-keys.ts';
import { metadataArguments } from './input-bindings.ts';
import { metadataBindingDefaults, metadataDefaults } from './input-defaults.ts';
import { metadataTagBindings } from './input-tags.ts';
import type { Constructible, ConstructorLike } from './instance-fields.ts';
import { isUnreadRest, literalMember, restElementOf } from './middleware-rest-copies.ts';
import { bindingIdentifiers } from './scope.ts';
import { bindingMemberName, takenApart } from './write-binding-paths.ts';
import { type Given, memberName } from './write-declarations.ts';
import { type Invocation, isCallable, sameNode } from './write-handed-formals.ts';
import type { Source } from './write-origin-values.ts';

/** A large spread keeps defaults beyond its proved prefix possible. */
const DEFAULT_PREFIX = 16;

/** Values that may supply unread positions, and original carriers whose members remain unread. */
export interface UnresolvedArguments {
  readonly values: readonly Expression[];
  readonly carriers: readonly Expression[];
}

/** A constructor's fixed argument prefix and the first position a spread may supply. */
export interface ConstructorInputs {
  readonly site: CallExpression | NewExpression;
  readonly given: readonly (Expression | undefined)[];
  readonly unknownFrom?: number | undefined;
  /** Arguments after native invocation normalization, when an unresolved spread still needs them. */
  readonly supplied?: readonly Expression[];
  readonly unresolved?: UnresolvedArguments;
}

/** A source constructor runs against the receiver selected at the original construction. */
export interface Construction {
  readonly made: Constructible;
  readonly receiver: Constructible;
  readonly inputs: ConstructorInputs;
}

/** The constructor chain and argument sites read for one receiver's initialization phase. */
export interface ConstructedInstance {
  readonly ctor: ConstructorLike | undefined;
  readonly bases: readonly Constructible[];
  readonly supplied: readonly ConstructorInputs[];
  readonly sites: Set<Node>;
  readonly defaultFields: Map<Expression, readonly Source[]>;
}

/** The fixed argument prefix of a direct, bound or reflected construction. */
export function constructionInputs(
  site: CallExpression | NewExpression,
  invocation: Invocation,
): ConstructorInputs {
  if (isCallExpression(site)) return reflectedInputs(site, invocation.actuals);
  if (invocation.callee === site.expression) return writtenInputs(site);
  return fixedInputs(site, invocation.actuals);
}

/** Arguments known to land before the first unresolved position. */
function fixedInputs(
  site: ConstructorInputs['site'],
  actuals: Invocation['actuals'],
): ConstructorInputs {
  const spread = actuals.findIndex((actual) => actual.spread);
  const fixed = spread === -1 ? actuals : actuals.slice(0, spread);
  return { site, given: fixed.map(({ value }) => value), unknownFrom: actuals[spread]?.index };
}

/** A quiet fixed spread supplies its written positions, even for destructured defaults. */
export function writtenInputs(
  site: CallExpression | NewExpression,
  given: readonly Expression[] = site.arguments ?? [],
): ConstructorInputs {
  if (given.every((argument) => !isSpreadElement(argument))) return { site, given };
  const inputs = prefixInputs(site, framedArgumentPrefix(site, given, DEFAULT_PREFIX));
  return inputs.unknownFrom === undefined ? inputs : { ...inputs, supplied: given };
}

/** The argument list is consumed after `newTarget` is evaluated. Aliased lists stay unknown. */
function reflectedInputs(site: CallExpression, actuals: Invocation['actuals']): ConstructorInputs {
  const list = site.arguments[1];
  const applied = actuals.findIndex(({ node }) => sameNode(node, list));
  const bound = fixedInputs(site, applied === -1 ? actuals : actuals.slice(0, applied));
  if (bound.unknownFrom !== undefined) return bound;
  if (list === undefined || !isArrayLiteralExpression(unwrapped(list)))
    return { ...bound, unknownFrom: bound.given.length };
  const own = prefixInputs(site, framedAppliedPrefix(site, list, DEFAULT_PREFIX));
  return {
    site,
    given: [...bound.given, ...own.given],
    unknownFrom: own.unknownFrom === undefined ? undefined : bound.given.length + own.unknownFrom,
  };
}

/** Keep only proved positions, allowing defaults past a bounded or unknown prefix. */
function prefixInputs(
  site: ConstructorInputs['site'],
  prefix: ReturnType<typeof framedArgumentPrefix>,
): ConstructorInputs {
  const count = prefix.knownLength ?? prefix.values.length;
  return {
    site,
    given: prefix.values.slice(0, count),
    unknownFrom:
      count === DEFAULT_PREFIX || prefix.unknown || prefix.alternatives !== undefined
        ? count
        : undefined,
  };
}

/** Use call-site positions for a source signature, keeping tag conventions unchanged. */
export function callParameterDefaults(
  fn: Node,
  call: Node,
  construction?: Invocation,
): readonly Expression[] {
  if (!isCallable(fn)) return [];
  if (isTaggedTemplateExpression(call)) {
    return hasParameterDefaults(fn)
      ? metadataDefaults(fn, metadataTagBindings(call, fn, new Map()), {
          provesMembers: accessorLiteralArgument,
        })
      : [];
  }
  if (!isCallExpression(call) && !isNewExpression(call)) return [];
  return applicableParameterDefaults(fn, () =>
    construction === undefined ? writtenInputs(call) : constructionInputs(call, construction),
  );
}

/** Only defaults applicable to the supplied positions can contribute an origin. */
export function applicableParameterDefaults(
  source: { readonly parameters: readonly ParameterDeclaration[] },
  inputs: () => ConstructorInputs,
): readonly Expression[] {
  if (!hasParameterDefaults(source)) return [];
  const { given, unknownFrom } = inputs();
  return metadataDefaults(source, metadataArguments(source, given, new Map()), {
    unknownFrom,
    provesMembers: accessorLiteralArgument,
  });
}

function hasParameterDefaults(source: {
  readonly parameters: readonly ParameterDeclaration[];
}): boolean {
  return source.parameters.some(
    (each) => each.initializer !== undefined || !isIdentifier(each.name),
  );
}

interface DefaultOrigin {
  readonly initializer: Expression;
  readonly value: Expression;
  readonly deep: boolean;
  readonly rest: boolean;
}

type BindingDeclaration = ParameterDeclaration | VariableDeclaration;

const DEFAULT_ORIGINS = new WeakMap<BindingDeclaration, Map<string, readonly DefaultOrigin[]>>();
const LOCAL_DEFAULTS = new WeakMap<VariableDeclaration, ReadonlySet<Expression>>();
const DATA_OBJECTS = new WeakMap<ObjectLiteralExpression, boolean>();

/** Each default relevant to a binding, with only its selected literal members where known. */
export function bindingDefaultOrigins(
  declaration: BindingDeclaration,
  name: string,
): readonly DefaultOrigin[] {
  const byName = DEFAULT_ORIGINS.get(declaration) ?? new Map<string, readonly DefaultOrigin[]>();
  const cached = byName.get(name);
  if (cached !== undefined) return cached;
  const candidates = bindingDefaultCandidates(declaration, name);
  const bound =
    candidates.length === 0
      ? undefined
      : bindingIdentifiers(declaration.name).find((each) => each.text === name);
  const rest = bound === undefined ? undefined : restElementOf(bound);
  const copied = rest !== undefined;
  const origins = candidates.flatMap((given) => {
    const value = defaultMember(given);
    const deep = given.keys.length > 0 && sameNode(value, given.value);
    const values = deep || rest === undefined ? [value] : restCopyValues(value, rest);
    return values.map((item) => ({ initializer: given.value, value: item, deep, rest: copied }));
  });
  byName.set(name, origins);
  DEFAULT_ORIGINS.set(declaration, byName);
  return origins;
}

/** Parameter root defaults are matched at the call, local binding defaults at their initializer. */
function bindingDefaultCandidates(declaration: BindingDeclaration, name: string): readonly Given[] {
  const { initializer } = declaration;
  if (!isVariableDeclaration(declaration)) {
    const { defaults, keys } = takenApart(declaration.name, name, 'unknown');
    return initializer === undefined ? defaults : [...defaults, { value: initializer, keys }];
  }
  if (initializer === undefined) return [];
  let selected = LOCAL_DEFAULTS.get(declaration);
  if (selected === undefined) {
    selected = new Set(
      metadataBindingDefaults(declaration.name, initializer, accessorLiteralArgument),
    );
    LOCAL_DEFAULTS.set(declaration, selected);
  }
  if (selected.size === 0) return [];
  return takenApart(declaration.name, name, 'unknown').defaults.filter(({ value }) =>
    selected.has(value),
  );
}

/** A written data literal can discard the entries its pattern consumes beside the rest copy. */
export function restCopyValues(value: Expression, rest: BindingElement): readonly Expression[] {
  const literal = unwrapped(value);
  const pattern = rest.parent;
  if (isArrayBindingPattern(pattern) && isArrayLiteralExpression(literal)) {
    const offset = pattern.elements.indexOf(rest);
    if (offset !== -1 && literal.elements.every((each) => !isSpreadElement(each)))
      return literal.elements.slice(offset);
  }
  if (
    isObjectBindingPattern(pattern) &&
    isObjectLiteralExpression(literal) &&
    ordinaryData(literal)
  )
    return objectRestValues(literal, pattern, rest);
  return [value];
}

/** Read only the effective own data values whose names are not definitely consumed. */
function objectRestValues(
  object: ObjectLiteralExpression,
  pattern: ObjectBindingPattern,
  rest: BindingElement,
): readonly Expression[] {
  const excluded = new Set(
    pattern.elements
      .filter((element) => element !== rest)
      .map((element) => bindingMemberName(element)),
  );
  const retained = new Set<Expression>();
  for (const property of object.properties) {
    if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) continue;
    const key = memberName(property.name);
    if (key === undefined || excluded.has(key)) continue;
    const selected = literalMember(object, key, undefined, 0);
    if (selected !== undefined && !isUnreadRest(selected)) retained.add(selected);
  }
  return [...retained];
}

/** Follow literal data only; an unresolved path keeps the entire possible default. */
function defaultMember({ value, keys }: Given): Expression {
  let selected = value;
  for (const key of keys) {
    const holder = unwrapped(selected);
    if (key === undefined || !ordinaryData(holder)) return value;
    const member = literalMember(holder, key, undefined, 0);
    if (member === undefined || isUnreadRest(member)) return value;
    selected = member;
  }
  return selected;
}

/** An earlier property read may run a getter, so require an ordinary data holder. */
function ordinaryData(value: Expression): boolean {
  if (isArrayLiteralExpression(value)) return true;
  if (!isObjectLiteralExpression(value)) return false;
  const cached = DATA_OBJECTS.get(value);
  if (cached !== undefined) return cached;
  const data = value.properties.every((property) => {
    if (isShorthandPropertyAssignment(property)) return true;
    if (!isPropertyAssignment(property) || isComputedPropertyName(property.name)) return false;
    const name = memberName(property.name);
    return name !== undefined && name !== '__proto__';
  });
  DATA_OBJECTS.set(value, data);
  return data;
}
