import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExportSpecifier,
  isExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isStringLiteral,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { literalBody, nullish, replacementBody } from './body-init.ts';
import { bodyOwner } from './body-owners.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { keyOf } from './decode-reads.ts';
import { initializerOf } from './framed-declarations.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedNativeConstructor, framedSourceValues } from './framed-sources.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { importedFetchArguments } from './imported-fetch-inputs.ts';
import { runsPerCall } from './kept-code.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { receiverSources } from './receiver-sources.ts';
import { wrappedRequestInputs } from './request-construction-wrappers.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { isScript } from './typescript.ts';
import { declaringOf, type Keys } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';
import { nativeBoundPrefixArguments } from './write-prototype-arguments.ts';

/**
 * Where the code hands the stream of a `Request`'s or a `Response`'s body to another body, which
 * takes it as it is, so that reading that one reads it, as Node 24 and workerd run them:
 * `new Response(response.body)`, `new Request(url, { body: response.body })`, `fetch(url, { body:
 * response.body })`. Each such stream changes the body it is of as the other is read.
 */

/** The platform's bodies, and what makes one of a stream it is given. */
const BODY_TAKERS: ReadonlySet<string> = new Set(['fetch', 'Request', 'Response']);
const BODY_CONSTRUCTORS: ReadonlySet<string> = new Set(['Request', 'Response']);
const RESPONSE: ReadonlySet<string> = new Set(['Response']);
const FETCH: ReadonlySet<string> = new Set(['fetch']);
const INPUT_TAKERS = new Set(['fetch', 'Request']);
const REQUEST = new Set(['Request']);
const BOUND_INPUT = { prefix: 3 } as const;

/** What reads the modules of a whole-program reading. */
interface ModuleReading {
  readonly parse: (file: string) => SourceFile;
}

/**
 * What `node` hands the body stream of to another body: of `new Response(stream)`, of the `body`
 * a `Request` or `fetch` is given written in place, `{ body: stream }` — the `Request` or the
 * `Response` each stream is the `body` of, through the constants it is declared by and `const
 * { body } = response`.
 */
function streamBodies(node: Node): readonly Expression[] {
  if (!isNewExpression(node) && !isCallExpression(node)) return [];
  const taker = nativeCallableSource(node.expression).path?.join('.') ?? '';
  // A call takes a body as native fetch alone does, through proven callable aliases too.
  if (BODY_TAKERS.has(taker) && (taker === 'fetch' || isNewExpression(node))) {
    return directStreamBodies(node, taker);
  }
  const fetched = isCallExpression(node) ? wrappedFetchStreams(node) : undefined;
  if (fetched !== undefined) return fetched;
  const forwarded = framedNativeArguments(node, BODY_CONSTRUCTORS);
  if (forwarded?.constructed !== true) return [];
  // An opaque applied list can still carry a retained body, but proves no selected slot.
  if (forwarded.args === undefined)
    return forwarded.applied === undefined ? [] : [forwarded.applied];
  const response = framedNativeConstructor(forwarded.target, RESPONSE);
  const supplied = nativeArgumentAt(node, forwarded.args, response ? 0 : 1);
  return streamOwners(response ? supplied : supplied.map((value) => givenBody(value)));
}

/** Existing raw owners remain beside the same native body position selected through tuples. */
function directStreamBodies(
  node: CallExpression | NewExpression,
  taker: string,
): readonly Expression[] {
  const [first, second] = node.arguments ?? [];
  const supplied = nativeArgumentAt(node, node.arguments ?? [], taker === 'Response' ? 0 : 1);
  return [
    ...streamOwners([taker === 'Response' ? first : givenBody(second)]),
    ...streamOwners(taker === 'Response' ? supplied : supplied.map((value) => givenBody(value))),
  ];
}

/** Native fetch wrappers retain an explicit init stream without proving caller-property history. */
function wrappedFetchStreams(call: CallExpression): readonly Expression[] | undefined {
  const forwarded = framedNativeArguments(call, FETCH);
  if (forwarded !== undefined && !forwarded.constructed) {
    if (forwarded.args === undefined) {
      const list = forwarded.applied;
      if (list === undefined) return [];
      const written = nativeCallableSource(list).source;
      const possible = isArrayLiteralExpression(written)
        ? nativeArgumentAt(call, written.elements, 1)
        : [];
      return [list, ...initStreamOwners(call, [...possible, ...selectedValues(list, '1', call)])];
    }
    return initStreamOwners(call, nativeArgumentAt(call, forwarded.args, 1));
  }
  if (nativeCallableSource(call.expression).path?.join('.') === 'fetch.call')
    return initStreamOwners(call, nativeArgumentAt(call, call.arguments, 2));
  const bound = boundCallOf(call);
  if (bound === undefined || nativeCallableSource(bound.source).path?.join('.') !== 'fetch')
    return undefined;
  const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, BOUND_INPUT.prefix);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0)
    return initStreamOwners(call, [
      ...nativeArgumentAt(bound.binding, bound.binding.arguments, 2),
      ...nativeArgumentAt(call, call.arguments, 0),
      ...nativeArgumentAt(call, call.arguments, 1),
    ]);
  const supplied = nativeArgumentAt(call, [...prefix.values.slice(1), ...call.arguments], 1);
  return initStreamOwners(call, supplied);
}

/** Selected init dictionaries keep the owners of the streams supplied in their body field. */
function initStreamOwners(
  call: CallExpression,
  options: readonly Expression[],
): readonly Expression[] {
  return streamOwners(
    options.flatMap((value) => [givenBody(value), ...selectedValues(value, 'body', call)]),
  );
}

function selectedValues(
  value: Expression,
  key: string,
  call: CallExpression,
): readonly Expression[] {
  return framedSelectedValues(value, [key], call)
    .filter((entry) => entry.keys.length === 0)
    .map((entry) => entry.value);
}

/** Source-known body stream expressions retain the native body that owns their state. */
function streamOwners(streams: readonly (Expression | undefined)[]): readonly Expression[] {
  const owners = new Set<Expression>();
  const seen = new Set<Expression>();
  const pending = streams.filter((value): value is Expression => value !== undefined);
  for (let stream = pending.pop(); stream !== undefined; stream = pending.pop()) {
    const value = unwrapped(stream);
    if (isSpreadElement(value) || seen.has(value)) continue;
    seen.add(value);
    const owner = bodyOwner(value);
    if (owner !== undefined) owners.add(owner);
    if (isIdentifier(value)) {
      const initial = initializerOf(value);
      if (initial !== undefined) pending.push(initial);
      assignedStreams(value, owners, pending);
    } else if (isConditionalExpression(value) || isBinaryExpression(value)) {
      pending.push(...(framedSourceValues(value) ?? []));
    }
  }
  return [...owners];
}

/** What the assignments to a stream variable hand it: their values, and the owner of a body one selects. */
function assignedStreams(name: Identifier, owners: Set<Expression>, pending: Expression[]): void {
  for (const source of framedAssignedSources(name)) {
    if (source.keys.length === 0) pending.push(source.value);
    else if (source.keys.length === 1 && source.keys[0] === 'body') owners.add(source.value);
  }
}

/** Existing stream handoffs and a Request input whose native body may be transferred immediately. */
export function handedBodies(node: Node): readonly Expression[] {
  return [
    ...streamBodies(node),
    ...requestInputs(node).filter((input) => !unchangedLocalInput(input)),
  ];
}

interface BodyHolder {
  readonly holder: string;
  readonly name: string;
  readonly path: readonly string[];
}

interface BodySelection<Holder extends BodyHolder> {
  readonly sourceOf: (held: Holder) => Node | undefined;
  readonly nativePathOf: (source: Expression) => string | undefined;
  readonly makesBody: (source: SourceFile) => boolean;
}

/**
 * Explicit stream handoffs keep the existing maker policy. A new Request input also reaches its
 * imported holder, unless its selected source proves a closed bodyless input or native URL read.
 */
export function handedBodyHolders<Holder extends BodyHolder>(
  node: Node,
  holders: (value: Expression) => readonly Holder[],
  reading: ModuleReading,
  selection: BodySelection<Holder>,
): readonly Holder[] {
  if (!runsPerCall(node)) return [];
  const streams = streamBodies(node).flatMap((owner) => holders(owner));
  const supplied = requestInputs(node, selection.nativePathOf).flatMap((input) =>
    holders(input).filter((held) => !unchangedHeldInput(held, input, selection)),
  );
  return [...streams, ...supplied].filter(
    (each) => isScript(each.holder) && selection.makesBody(reading.parse(each.holder)),
  );
}

interface BodyInputArguments {
  readonly given: readonly Expression[];
  readonly direct: boolean;
  readonly possible?: readonly Expression[];
}

/** Native Request construction and fetch may take the body of their first input immediately. */
function requestInputs(
  node: Node,
  nativePathOf?: (source: Expression) => string | undefined,
): readonly Expression[] {
  if (!isNewExpression(node) && !isCallExpression(node)) return [];
  const selected = requestArguments(node, nativePathOf);
  if (selected === undefined) return [];
  if (selected.possible !== undefined) return selected.possible;
  const prefix = framedArgumentPrefix(node, selected.given);
  if (selected.direct && !prefix.unknown && (prefix.alternatives?.length ?? 0) === 0) {
    const body = literalBody(prefix.values[1]);
    if (body.known && body.value !== undefined && replacementBody(body.value)) return [];
  }
  return nativeArgumentAt(node, selected.given, 0);
}

/** Existing native wrapper proofs keep fetch's input position without following ordinary results. */
function requestArguments(
  call: CallExpression | NewExpression,
  nativePathOf?: (source: Expression) => string | undefined,
): BodyInputArguments | undefined {
  const source = nativeCallableSource(call.expression).path?.join('.');
  if (isNewExpression(call)) {
    return source === 'Request' || nativePathOf?.(call.expression) === 'Request'
      ? { given: call.arguments ?? [], direct: true }
      : (boundRequestArguments(call) ?? importedBoundRequestArguments(call, nativePathOf));
  }
  if (source === 'fetch' || nativePathOf?.(call.expression) === 'fetch')
    return { given: call.arguments, direct: true };
  const forwarded = forwardedInput(call, nativePathOf);
  if (forwarded !== undefined) {
    if (forwarded.args !== undefined) return { given: forwarded.args, direct: false };
    return {
      given: [],
      direct: false,
      possible: forwarded.applied === undefined ? [] : [forwarded.applied],
    };
  }
  const fetched = importedFetchArguments(call, nativePathOf);
  if (fetched !== undefined) return fetched;
  const constructed = wrappedRequestInputs(call, nativePathOf);
  if (constructed !== undefined) return constructed;
  // An uncertain spread does not erase the input slot after a native call's explicit receiver.
  if (source === 'fetch.call')
    return {
      given: [],
      direct: false,
      possible: nativeArgumentAt(call, call.arguments, 1),
    };
  return boundFetchArguments(call);
}

/** Native Request constructions and fetch calls retain their separate invocation requirements. */
function forwardedInput(
  call: CallExpression | NewExpression,
  nativePathOf?: (source: Expression) => string | undefined,
): ReturnType<typeof framedNativeArguments> {
  const importedRequest = (target: Expression): boolean => nativePathOf?.(target) === 'Request';
  const forwarded = framedNativeArguments(call, INPUT_TAKERS, importedRequest);
  if (forwarded === undefined) return undefined;
  const request =
    framedNativeConstructor(forwarded.target, REQUEST) || importedRequest(forwarded.target);
  return forwarded.constructed === request ? forwarded : undefined;
}

/** A native bound Request consumes captured or supplied input, never its ignored bound receiver. */
function boundRequestArguments(call: NewExpression): BodyInputArguments | undefined {
  const bound = boundCallOf({ expression: nativeCallableSource(call.expression).source });
  if (
    bound === undefined ||
    !framedNativeConstructor(bound.source, REQUEST) ||
    !unchangedNativeBind(bound.source, bound.binding, REQUEST)
  )
    return undefined;
  const given = nativeBoundPrefixArguments(call, REQUEST, 1, bound);
  if (given !== undefined) return { given, direct: false };
  return {
    given: [],
    direct: false,
    possible: [
      ...nativeArgumentAt(bound.binding, bound.binding.arguments, 1),
      ...nativeArgumentAt(call, call.arguments ?? [], 0),
    ],
  };
}

/** An imported constructor identity proves no bind history, so construction retains all possible inputs. */
function importedBoundRequestArguments(
  call: NewExpression,
  nativePathOf: ((source: Expression) => string | undefined) | undefined,
): BodyInputArguments | undefined {
  const bound = boundCallOf({ expression: nativeCallableSource(call.expression).source });
  if (bound === undefined || nativePathOf?.(bound.source) !== 'Request') return undefined;
  return {
    given: [],
    direct: false,
    possible: [...bound.binding.arguments, ...(call.arguments ?? [])].map((value) =>
      isSpreadElement(value) ? value.expression : value,
    ),
  };
}

/** A bound native fetch excludes only a proven this slot; uncertain prefixes retain both sources. */
function boundFetchArguments(call: CallExpression): BodyInputArguments | undefined {
  const bound = boundCallOf(call);
  if (bound === undefined || nativeCallableSource(bound.source).path?.join('.') !== 'fetch')
    return undefined;
  const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, BOUND_INPUT.prefix);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0)
    return {
      given: [],
      direct: false,
      possible: [
        ...nativeArgumentAt(bound.binding, bound.binding.arguments, 1),
        ...nativeArgumentAt(call, call.arguments, 0),
      ],
    };
  return { given: [...prefix.values.slice(1), ...call.arguments], direct: false };
}

/** Written text only; evaluating native helpers would not prove their runtime replacement result. */
function literalText(value: Node): boolean {
  return isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value);
}

/** A selected native Request construction; ordinary call answers and constructor results stay opaque. */
function requestConstruction(
  value: Node,
  nativePathOf?: (source: Expression) => string | undefined,
): Expression | undefined {
  const made = unwrappedNode(value);
  return isNewExpression(made) &&
    (nativeCallableSource(made.expression).path?.join('.') === 'Request' ||
      nativePathOf?.(made.expression) === 'Request')
    ? made
    : undefined;
}

/** A native Request of known URL text and no nonnull body has no input stream to transfer. */
function bodyless(value: Node, nativePathOf?: (source: Expression) => string | undefined): boolean {
  const made = requestConstruction(value, nativePathOf);
  if (made === undefined || !isNewExpression(made)) return false;
  const [first, second] = made.arguments ?? [];
  if (first === undefined || !literalText(unwrapped(first))) return false;
  const body = literalBody(second);
  return body.known && (body.value === undefined || nullish(body.value));
}

/** A known local input uses the same selected-source proof as an imported holder. */
function unchangedLocalInput(input: Expression): boolean {
  const path: string[] = [];
  let value = unwrapped(input);
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = keyOf(value);
    if (key === undefined) return false;
    path.unshift(key);
    value = unwrapped(value.expression);
  }
  return unchangedSelectedInput(value, path, input);
}

/** The existing held export and member path select source candidates without inventing returns. */
function unchangedHeldInput<Holder extends BodyHolder>(
  held: Holder,
  input: Expression,
  selection: BodySelection<Holder>,
): boolean {
  if (!isScript(held.holder)) return false;
  const value = selection.sourceOf(held);
  return (
    value !== undefined && unchangedSelectedInput(value, held.path, input, selection.nativePathOf)
  );
}

/** Only closed whole bindings and a function's direct data field have complete selected sources. */
function unchangedSelectedInput(
  value: Node,
  path: Keys,
  input: Expression,
  nativePathOf?: (source: Expression) => string | undefined,
): boolean {
  if (!isIdentifier(value)) return false;
  const selected = closedSources(value, path, input);
  if (selected?.every((each) => literalText(each) || bodyless(each, nativePathOf)) === true)
    return true;
  if (path.at(-1) !== 'url') return false;
  const requests = closedSources(value, path.slice(0, -1), input);
  return requests?.every((each) => requestConstruction(each, nativePathOf) !== undefined) ?? false;
}

/** A positive member selector is complete only in these narrow, non-exposed source shapes. */
function closedSources(
  name: Identifier,
  path: Keys,
  input: Expression,
): readonly Node[] | undefined {
  if (!closedSelection(name, path) || !closedRoot(name, path, input)) return undefined;
  const selected = receiverSources(name, path).map((value) => {
    return unwrappedNode(
      path.length === 0 && isIdentifier(value) && rootBinding(value) === rootBinding(name)
        ? (initializerOf(value) ?? value)
        : value,
    );
  });
  return selected.length === 0 ? undefined : selected;
}

/** Whole variable bindings or one explicit field of a function, never arbitrary object selections. */
function closedSelection(name: Identifier, path: Keys): boolean {
  const binding = rootBinding(name);
  if (binding === undefined) return false;
  if (path.length === 0) return isVariableDeclaration(binding) && isIdentifier(binding.name);
  return path.length === 1 && path[0] !== undefined && isFunctionDeclaration(binding);
}

/** The selector keeps declaration nodes as well as expressions. */
function unwrappedNode(value: Node): Node {
  return isExpression(value) ? unwrapped(value) : value;
}

/** The lexical binding identity used by the existing selected-member index. */
function rootBinding(name: Identifier): Node | undefined {
  const declared = declaringOf(name);
  return declared?.variable ?? declared?.own;
}

/** A closed root is only assigned directly at the selected path; no alias or call exposes it. */
function closedRoot(name: Identifier, path: Keys, input: Expression): boolean {
  const binding = rootBinding(name);
  if (binding === undefined) return false;
  const pending: Node[] = [name.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (
      node !== name &&
      isIdentifier(node) &&
      readsBinding(node) &&
      rootBinding(node) === binding &&
      !inputRead(node, input) &&
      !directRootAssignment(node, path)
    )
      return false;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** The current constructor's input read adds no other exposure to its own proof. */
function inputRead(node: Node, input: Expression): boolean {
  return (
    node.getSourceFile() === input.getSourceFile() && node.pos >= input.pos && node.end <= input.end
  );
}

/** A plain selected assignment is already included among the receiver worklist's candidates. */
function directRootAssignment(name: Identifier, path: Keys): boolean {
  let { at, parent } = useOf(name);
  const selected: string[] = [];
  while (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
  ) {
    const key = keyOf(parent);
    if (key === undefined) return false;
    selected.push(key);
    ({ at, parent } = useOf(parent));
  }
  if (isExportSpecifier(parent)) return true;
  if (
    !isBinaryExpression(parent) ||
    parent.left !== at ||
    parent.operatorToken.kind !== SyntaxKind.EqualsToken ||
    !isExpressionStatement(useOf(parent).parent)
  )
    return false;
  if (selected.length === 0) return path.length === 0;
  return (
    path.length === 1 &&
    selected.length === 1 &&
    selected[0] !== '__proto__' &&
    isFunctionDeclaration(rootBinding(name) ?? name)
  );
}

/** The `body` options written in place give: `{ body: stream }`, `{ body }`. */
function givenBody(options: Expression | undefined): Expression | undefined {
  const value = options === undefined ? undefined : unwrapped(options);
  if (value === undefined || !isObjectLiteralExpression(value)) return undefined;
  let body: Expression | undefined;
  for (const member of value.properties) {
    if (isPropertyAssignment(member) && memberName(member.name) === 'body')
      body = member.initializer;
    else if (
      isShorthandPropertyAssignment(member) &&
      isIdentifier(member.name) &&
      member.name.text === 'body'
    )
      body = member.name;
  }
  return body;
}
