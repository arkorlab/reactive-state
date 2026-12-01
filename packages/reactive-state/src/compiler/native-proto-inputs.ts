import {
  type CallExpression,
  type ConditionalExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
  type PropertyAccessExpression,
  type Statement,
  isArrayLiteralExpression,
  isArrowFunction,
  isAwaitExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isImportDeclaration,
  isNamedImports,
  isNamespaceImport,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedLogicalValues } from './framed-native-logical-values.ts';
import { framedCondition } from './framed-sources.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { type CallbackSite, callableUses, callbackSiteOf } from './native-proto-callbacks.ts';
import { callableDeclaration, entryFunction, isConstVariable } from './native-proto-entries.ts';
import { memberWriteSelections } from './native-proto-member-writes.ts';
import {
  type ExpressionSelection,
  bindingProjectionOf,
  elementIndex,
  forInObject,
  forOfSelection,
  MAX_NODE_VISITS,
  MAX_SELECTION_KEYS,
  restAssignedSelections,
  selectArrayMembers,
  selectObjectMembers,
} from './native-proto-selections.ts';

/**
 * Whether a computed key holds what the client sends: a parameter of an entry function, or of a
 * function in the same module called directly with one (projected through object, tuple and rest
 * bindings); `headers()` or `cookies()` of `next/headers` (named or namespace-imported); through
 * aliases, assignments, destructuring, member reads and writes, conditionals, logical fallbacks,
 * `await`, templates, `new URL(…)`, native `String(…)`, and the carrying request methods.
 */

/** Methods whose result holds what their receiver holds of what the client sent. */
const CARRYING = new Set(['formData', 'get', 'json', 'text', 'trim']);
const REQUEST_STATE = new Set(['cookies', 'headers']);

interface Selection {
  readonly keys: readonly (string | undefined)[];
  readonly widened: boolean;
  readonly hops: number;
  readonly seen: Map<Node, Set<string>>;
}

/** Whether `node` may evaluate to a key text derived from client-controlled request input. */
export function isClientKey(node: Expression): boolean {
  return clientSelected(node, { keys: [], widened: false, hops: 0, seen: new Map() });
}

function rootSelection(selection: Selection): Selection {
  return { keys: [], widened: false, hops: selection.hops, seen: selection.seen };
}

function widenSelection(selection: Selection): Selection {
  return { keys: [undefined], widened: true, hops: selection.hops, seen: selection.seen };
}

function withKeys(selection: Selection, keys: readonly (string | undefined)[]): Selection {
  return selection.widened ? widenSelection(selection) : { ...selection, keys };
}

function rememberSelection(value: Expression, selection: Selection): 'visit' | 'seen' | 'widen' {
  const key = selection.widened
    ? `${String(selection.hops)}:*`
    : JSON.stringify([selection.hops, ...selection.keys]);
  const visited = selection.seen.get(value) ?? new Set<string>();
  if (visited.has(key)) return 'seen';
  if (!selection.widened && visited.size >= MAX_NODE_VISITS) return 'widen';
  visited.add(key);
  selection.seen.set(value, visited);
  return 'visit';
}

function enterSelection(value: Expression, selection: Selection): Selection | undefined {
  const bounded =
    !selection.widened && selection.keys.length > MAX_SELECTION_KEYS
      ? widenSelection(selection)
      : selection;
  const status = rememberSelection(value, bounded);
  if (status === 'visit') return bounded;
  if (status === 'seen') return undefined;
  const widened = widenSelection(bounded);
  return rememberSelection(value, widened) === 'visit' ? widened : undefined;
}

function clientSelected(node: Expression, selection: Selection): boolean {
  let value = unwrapped(node);
  let current = enterSelection(value, selection);
  if (current === undefined) return false;
  while (isAwaitExpression(value)) {
    value = unwrapped(value.expression);
    current = enterSelection(value, current);
    if (current === undefined) return false;
  }
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value))
    return clientMember(value, current);
  if (isIdentifier(value)) return clientName(value, current);
  return clientComposite(value, current);
}

function clientComposite(value: Expression, selection: Selection): boolean {
  if (isConditionalExpression(value)) return clientConditional(value, selection);
  const logical = framedLogicalValues(value);
  if (logical !== undefined) return logical.some((branch) => clientSelected(branch, selection));
  if (isObjectLiteralExpression(value))
    return anySelection(selectObjectMembers(value, selection.keys), selection);
  if (isArrayLiteralExpression(value))
    return anySelection(selectArrayMembers(value, selection.keys, true), selection);
  if (isTemplateExpression(value)) {
    return value.templateSpans.some((span) =>
      clientSelected(span.expression, rootSelection(selection)),
    );
  }
  if (isNewExpression(value)) return clientConstruction(value, selection);
  return isCallExpression(value) && clientCall(value, selection);
}

function clientConditional(value: ConditionalExpression, selection: Selection): boolean {
  const known = framedCondition(value.condition);
  if (known !== undefined)
    return clientSelected(known ? value.whenTrue : value.whenFalse, selection);
  return clientSelected(value.whenTrue, selection) || clientSelected(value.whenFalse, selection);
}

function anySelection(entries: readonly ExpressionSelection[], selection: Selection): boolean {
  return entries.some((each) => clientSelected(each.value, withKeys(selection, each.keys)));
}

function clientMember(
  access: ElementAccessExpression | PropertyAccessExpression,
  selection: Selection,
): boolean {
  const key = frameMemberName(access);
  if (clientSelected(access.expression, withKeys(selection, [key, ...selection.keys]))) return true;
  return (
    selection.keys.length > 0 &&
    anySelection(memberWriteSelections(access, selection.keys), selection)
  );
}

function clientConstruction(value: NewExpression, selection: Selection): boolean {
  if (nativeCallableSource(unwrapped(value.expression)).path?.join('.') !== 'URL') return false;
  return (value.arguments ?? []).some((each) => clientArgument(each, rootSelection(selection)));
}

function clientCall(call: CallExpression, selection: Selection): boolean {
  if (
    selection.keys.length > 0 &&
    anySelection(memberWriteSelections(call, selection.keys), selection)
  )
    return true;
  const callee = unwrapped(call.expression);
  if (nativeCallableSource(callee).path?.join('.') === 'String') {
    const [first] = call.arguments;
    return first !== undefined && clientArgument(first, rootSelection(selection));
  }
  if (requestState(callee)) return true;
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const method = frameMemberName(callee);
  return (
    method !== undefined &&
    CARRYING.has(method) &&
    clientSelected(callee.expression, rootSelection(selection))
  );
}

function clientArgument(argument: Expression, selection: Selection): boolean {
  return isSpreadElement(argument)
    ? clientSelected(argument.expression, withKeys(selection, [undefined, ...selection.keys]))
    : clientSelected(argument, selection);
}

/** `headers` or `cookies` of `next/headers`, imported by name, alias or module namespace. */
function requestState(callee: Expression): boolean {
  let value = unwrapped(callee);
  let keys: readonly string[] = [];
  const seen = new Set<Node>();
  while (!seen.has(value)) {
    seen.add(value);
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      const key = frameMemberName(value);
      if (key === undefined) return false;
      keys = [key, ...keys];
      value = unwrapped(value.expression);
      continue;
    }
    const alias = isIdentifier(value) ? constantAlias(value) : undefined;
    if (alias === undefined) break;
    keys = [...alias.keys, ...keys];
    value = alias.source;
  }
  if (!isIdentifier(value) || frameDeclarationOf(value) !== undefined) return false;
  return importedRequestState(value, keys);
}

function constantAlias(
  name: Identifier,
): { readonly source: Expression; readonly keys: readonly string[] } | undefined {
  const projected = bindingProjectionOf(name, []);
  if (projected === undefined || projected.omitted || projected.defaults.length > 0)
    return undefined;
  const { binding } = projected;
  if (
    !isVariableDeclaration(binding) ||
    binding.initializer === undefined ||
    !isConstVariable(binding)
  )
    return undefined;
  const keys: string[] = [];
  for (const key of projected.keys) {
    if (key === undefined) return undefined;
    keys.push(key);
  }
  return { source: unwrapped(binding.initializer), keys };
}

function importedRequestState(name: Identifier, keys: readonly string[]): boolean {
  return name
    .getSourceFile()
    .statements.some((statement) => matchesHeadersImport(statement, name, keys));
}

function matchesHeadersImport(
  statement: Statement,
  name: Identifier,
  keys: readonly string[],
): boolean {
  if (
    !isImportDeclaration(statement) ||
    !isStringLiteral(statement.moduleSpecifier) ||
    statement.moduleSpecifier.text !== 'next/headers'
  )
    return false;
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) return false;
  const named = clause.namedBindings;
  if (named === undefined) return false;
  if (isNamespaceImport(named))
    return named.name.text === name.text && keys.length === 1 && REQUEST_STATE.has(keys[0] ?? '');
  return (
    keys.length === 0 &&
    isNamedImports(named) &&
    named.elements.some((each) => {
      return (
        !each.isTypeOnly &&
        each.name.text === name.text &&
        REQUEST_STATE.has((each.propertyName ?? each.name).text)
      );
    })
  );
}

function clientName(name: Identifier, selection: Selection): boolean {
  const declared = frameDeclarationOf(name);
  if (declared === undefined) return false;
  if (clientBoundName(name, selection)) return true;
  if (
    framedAssignedSources(name).some((each) =>
      clientSelected(each.value, withKeys(selection, [...each.keys, ...selection.keys])),
    )
  )
    return true;
  if (anySelection(restAssignedSelections(name, declared, selection.keys), selection)) return true;
  return (
    selection.keys.length > 0 &&
    anySelection(memberWriteSelections(name, selection.keys), selection)
  );
}

function clientBoundName(name: Identifier, selection: Selection): boolean {
  const projected = bindingProjectionOf(name, selection.keys);
  if (projected === undefined) return false;
  if (anySelection(projected.defaults, selection)) return true;
  if (projected.omitted) return false;
  const full = withKeys(selection, projected.keys);
  const { binding } = projected;
  if (binding.initializer !== undefined && clientSelected(binding.initializer, full)) return true;
  const iterated = forOfSelection(binding, projected.keys);
  if (iterated !== undefined && clientSelected(iterated.value, withKeys(selection, iterated.keys)))
    return true;
  const enumerated = forInObject(binding);
  if (enumerated !== undefined && clientSelected(enumerated, rootSelection(selection))) return true;
  return isParameterDeclaration(binding) && clientParameter(binding, full);
}

/**
 * A parameter of an entry function, of a function its module calls directly with client input, or
 * the element (or array) parameter of a callback an array method runs over client input.
 */
function clientParameter(parameter: ParameterDeclaration, selection: Selection): boolean {
  const fn = parameter.parent;
  if (!isFunctionDeclaration(fn) && !isFunctionExpression(fn) && !isArrowFunction(fn)) return false;
  if (entryFunction(fn)) return true;
  const index = fn.parameters.indexOf(parameter);
  if (index === -1) return false;
  const declaration = callableDeclaration(fn);
  const uses =
    declaration === undefined ? undefined : callableUses(fn.getSourceFile(), declaration);
  const bounded =
    !selection.widened && selection.keys.length > MAX_SELECTION_KEYS
      ? widenSelection(selection)
      : selection;
  if (
    iteratedParameter(parameter, index, bounded, [callbackSiteOf(fn), ...(uses?.callbacks ?? [])])
  )
    return true;
  if (uses === undefined || selection.hops > 0) return false;
  const next: Selection = { ...bounded, hops: 1 };
  return uses.calls.some((call) => {
    return parameter.dotDotDotToken === undefined
      ? positionalArgument(call, index, next)
      : restArguments(call, index, next);
  });
}

/** Whether array methods hand `parameter` an element (or the array) of what the client sends. */
function iteratedParameter(
  parameter: ParameterDeclaration,
  index: number,
  selection: Selection,
  sites: readonly (CallbackSite | undefined)[],
): boolean {
  if (parameter.dotDotDotToken !== undefined) return false;
  return sites.some((site) => site !== undefined && siteHoldsClient(site, index, selection));
}

function siteHoldsClient(site: CallbackSite, index: number, selection: Selection): boolean {
  const elements = withKeys(selection, [undefined, ...selection.keys]);
  if (index === site.element) return clientSelected(site.receiver, elements);
  if (index === site.element + 2) return clientSelected(site.receiver, selection);
  if (index !== 0 || !site.reducing) return false;
  return site.seed === undefined
    ? clientSelected(site.receiver, elements)
    : clientArgument(site.seed, selection);
}

function positionalArgument(call: CallExpression, index: number, selection: Selection): boolean {
  for (let at = 0; at <= index; at += 1) {
    const argument = call.arguments[at];
    if (argument === undefined) return false;
    if (isSpreadElement(argument)) return spreadArguments(call.arguments.slice(at), selection);
  }
  const target = call.arguments[index];
  return target !== undefined && clientSelected(target, selection);
}

function restArguments(call: CallExpression, index: number, selection: Selection): boolean {
  if (call.arguments.slice(0, index).some((each) => isSpreadElement(each)))
    return spreadArguments(call.arguments, withKeys(selection, restTail(selection.keys)));
  const [firstKey, ...tail] = selection.keys;
  const offset = firstKey === undefined ? undefined : elementIndex(firstKey);
  if (offset !== undefined)
    return positionalArgument(call, index + offset, withKeys(selection, tail));
  if (firstKey !== undefined) return false;
  return spreadArguments(call.arguments.slice(index), withKeys(selection, tail));
}

function restTail(keys: readonly (string | undefined)[]): readonly (string | undefined)[] {
  if (keys.length === 0) return [];
  const [first, ...tail] = keys;
  if (first === undefined) return tail;
  return elementIndex(first) === undefined ? keys : tail;
}

function spreadArguments(argumentsList: readonly Expression[], selection: Selection): boolean {
  return argumentsList.some((each) => clientArgument(each, selection));
}
