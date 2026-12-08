import {
  type CallExpression,
  type Expression,
  type Identifier,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
  type SourceFile,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  isTypeAssertion,
  isTypeNode,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { constantInitializer, framedNativeConstructor } from './framed-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  awaitedContext,
  elementContext,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { Keys } from './write-declarations.ts';
import type { HeldImport } from './write-import-origins.ts';

/**
 * What a read of a native FormData answers of the values the code inserts into it: a File it is
 * given without a file name is the entry itself, so a write through what `get`, `getAll`, `values`,
 * `entries`, the form's own iteration or its `forEach` answers writes the inserted value.
 */

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

const FORMS = new Set(['FormData']);
const NATIVE_INSERTS = new Set(['FormData.prototype.append', 'FormData.prototype.set']);
const INSERTS = new Set(['append', 'set']);
/** The keys a read selects before an entry's value: none, an index, an index and a tuple slot. */
const ENTRY = { value: 0, element: 1, tuple: 2, filename: 3 } as const;
const READS: ReadonlyMap<string, number> = new Map([
  ['entries', ENTRY.tuple],
  ['get', ENTRY.value],
  ['getAll', ENTRY.element],
  ['values', ENTRY.element],
]);
const INDEX = /^(?:0|[1-9]\d*)$/u;
/** Operators whose value is either operand, and those whose value is the right one. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);
const LAST: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.CommaToken, SyntaxKind.EqualsToken]);
const ASSIGNMENTS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** A read of an entry's value: the form it reads, the keys before the value, a callback's own. */
interface FormRead {
  readonly receiver: Expression;
  readonly consumed: number;
  readonly prefix: readonly string[];
}

/** An inserted value, or what a list of the call's unknown arguments holds (`whole`). */
interface Inserted {
  readonly value: Expression;
  readonly whole: boolean;
}

/** The lexical bindings of a file: whole aliases, native constructions, and insertions. */
interface FormIndex {
  readonly links: Map<FrameBinding, Set<FrameBinding>>;
  readonly holders: Map<NewExpression, FrameBinding[]>;
  readonly native: Set<FrameBinding>;
  readonly inserts: Map<FrameBinding, Inserted[]>;
  readonly constructed: Map<NewExpression, Inserted[]>;
}

const INDEXES = new WeakMap<SourceFile, FormIndex>();

/** What one query marks of a form it follows the values of: by the read's keys, then whole. */
const FOLLOWING = { part: 'form-data:part', whole: 'form-data:whole' } as const;

/** The values inserted into a read's form, and the bindings and constructions it may be. */
interface Form {
  readonly inserted: readonly Inserted[];
  readonly nodes: readonly Node[];
}

/** A native FormData read retains every value a source-known insertion may have put in it. */
export function heldByFormDataRead(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const selection = membersOff(value, scene.awaitedAt ?? []);
  const { awaitedAt } = selection;
  const elements = scene.elements === true;
  const keys = [...selection.keys, ...path];
  const read = formRead(selection.of, keys, elements);
  const retained = read === undefined ? [] : heldByRead({ ...read, keys }, awaitedAt, scene, held);
  // Asked with `elements`, `path` may stop where an unknown key reads on — `tuple[index]` of
  // `const [tuple] = form` — or start past an index the caller consumed of `value`, as
  // `Array.from(…)[0]`, a spread and `next().value` do. Both are followed where they differ, the
  // latter not where `value` is an entry — a string or a File — whose elements hold nothing.
  if (!elements || path.length === 0) return retained;
  const past: Keys = [...selection.keys, undefined, ...path];
  const pastRead = formRead(selection.of, past, elements);
  return pastRead === undefined || entryAt(pastRead) === selection.keys.length
    ? retained
    : [...retained, ...heldByRead({ ...pastRead, keys: past }, awaitedAt, scene, held)];
}

/** The offset of a read's entry among the keys read off it, past a callback's own. */
function entryAt(read: FormRead): number {
  return read.consumed - read.prefix.length;
}

/** What the values inserted into the forms a read reads retain past the keys it reads them by. */
function heldByRead(
  read: FormRead & { readonly keys: Keys },
  awaitedAt: readonly number[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const { keys } = read;
  const form = formOf(read.receiver);
  if (form.inserted.length === 0) return [];
  // A read of the form while its values are followed reads an entry an inserted value reads, by a
  // path that may grow each time: its values are followed whole, once, which holds whatever a
  // deeper read of the form answers. Only a read whose every form is already followed whole adds
  // nothing; a read that may also select another form follows that one too.
  const marked = form.nodes.map((node) => scene.get(node) ?? new Set<string>());
  if (marked.length > 0 && marked.every((each) => each.has(FOLLOWING.whole))) return [];
  const whole = marked.some((each) => each.has(FOLLOWING.part) || each.has(FOLLOWING.whole));
  const context = readContext(scene, awaitedAt, read);
  const mark = whole ? FOLLOWING.whole : FOLLOWING.part;
  for (const node of form.nodes) context.set(node, new Set([...(context.get(node) ?? []), mark]));
  const rest = whole ? [] : knownKeys([...read.prefix, ...keys].slice(read.consumed));
  const contents = elementContext(context, true);
  return form.inserted.flatMap((each) => {
    const origins = each.whole ? held(each.value, [], contents) : held(each.value, rest, context);
    return origins.map((origin): HeldImport => ({ ...origin, fromCall: true }));
  });
}

/** The fulfillments a read keeps past the keys it consumes of its prefix and its use's keys. */
function readContext(scene: Scene, awaitedAt: readonly number[], read: FormRead): Scene {
  const shift = entryAt(read);
  const awaited = awaitedContext(scene, awaitedAt);
  return returnedContext(shiftedContext(awaited, Math.max(0, shift), Math.max(0, -shift)));
}

/** The entry read `of` answers by `keys`, if any: a method's, an iteration's, a callback's. */
function formRead(of: Expression, keys: Keys, elements: boolean): FormRead | undefined {
  const at = unwrapped(of);
  if (isIdentifier(at)) return callbackRead(at, keys);
  if (isNewExpression(at))
    return framedNativeConstructor(at.expression, FORMS) && selects(keys, ENTRY.tuple, elements)
      ? { receiver: at, consumed: ENTRY.tuple, prefix: [] }
      : undefined;
  if (!isCallExpression(at)) return undefined;
  const borrowed = borrowedRead(at, keys, elements);
  if (borrowed !== undefined) return borrowed;
  const member = unwrapped(at.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const method = frameMemberName(member) ?? '';
  if (method === 'next') return nextRead(at, member.expression, keys, elements);
  const consumed = READS.get(method);
  return consumed !== undefined && selects(keys, consumed, elements)
    ? { receiver: member.expression, consumed, prefix: [] }
    : undefined;
}

/** A `get`, `getAll`, `values` or `entries` that `call`, `apply` or `Reflect.apply` reads of a receiver. */
function borrowedRead(call: CallExpression, keys: Keys, elements: boolean): FormRead | undefined {
  const parts = borrowedParts(call);
  const method = parts === undefined ? undefined : unwrapped(parts.method);
  if (
    parts === undefined ||
    method === undefined ||
    (!isPropertyAccessExpression(method) && !isElementAccessExpression(method))
  )
    return undefined;
  const consumed = READS.get(frameMemberName(method) ?? '');
  return consumed !== undefined && selects(keys, consumed, elements)
    ? { receiver: parts.receiver, consumed, prefix: [] }
    : undefined;
}

/** An iterator's `next().value` is its next element, as an index selects one. */
function nextRead(
  call: CallExpression,
  iterator: Expression,
  keys: Keys,
  elements: boolean,
): FormRead | undefined {
  if (call.arguments.length > 0 || keys[0] !== 'value') return undefined;
  const source = constantValue(iterator);
  if (!isCallExpression(source)) return undefined;
  const member = unwrapped(source.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const consumed = READS.get(frameMemberName(member) ?? '');
  return consumed !== undefined &&
    consumed >= ENTRY.element &&
    selects([undefined, ...keys.slice(1)], consumed, elements)
    ? { receiver: member.expression, consumed, prefix: [] }
    : undefined;
}

/**
 * Whether `keys` reach an entry's value past what the read selects — an index, a tuple's value slot
 * — or stop short of it where what they select is consumed whole, as a spread consumes it.
 */
function selects(keys: Keys, consumed: number, elements: boolean): boolean {
  if (keys.length === 0) return consumed === ENTRY.value || elements;
  if (consumed === ENTRY.value) return true;
  const [index, slot] = keys;
  if (index !== undefined && !INDEX.test(index)) return false;
  if (consumed === ENTRY.element) return true;
  if (keys.length === 1) return elements;
  return slot === undefined || slot === '1';
}

/**
 * The first parameter of a function written as the callback of `forEach` is each entry's value; a
 * rest parameter is the argument list, `[value, name, form]`, whose first or unknown element is.
 */
function callbackRead(name: Identifier, keys: Keys): FormRead | undefined {
  const selected = frameBindingOf(name);
  if (selected === undefined || !isParameterDeclaration(selected.binding)) return undefined;
  const receiver = forEachReceiver(selected.binding);
  if (receiver === undefined) return undefined;
  if (selected.binding.dotDotDotToken === undefined)
    return { receiver, consumed: ENTRY.value, prefix: selected.keys };
  const [index] = [...selected.keys, ...keys];
  // The whole list — changed by `shift`, handed on, iterated — may still hand out the value.
  return index === undefined || index === '0'
    ? { receiver, consumed: ENTRY.element, prefix: selected.keys }
    : undefined;
}

/** The receiver of the `forEach` whose directly written callback takes `binding` first. */
function forEachReceiver(binding: ParameterDeclaration): Expression | undefined {
  const callback = binding.parent;
  if (!isArrowFunction(callback) && !isFunctionExpression(callback)) return undefined;
  const first = callback.parameters.find(
    (each) => !isIdentifier(each.name) || each.name.text !== 'this',
  );
  if (first !== binding) return undefined;
  const { at, parent } = useOf(callback);
  if (!isCallExpression(parent) || !isExpression(at) || parent.arguments[0] !== at)
    return undefined;
  const member = unwrapped(parent.expression);
  return (isPropertyAccessExpression(member) || isElementAccessExpression(member)) &&
    frameMemberName(member) === 'forEach'
    ? member.expression
    : undefined;
}

/** `node` past what changes nothing of it: parentheses, assertions — `<T>x` too — and `!`. */
function bare(node: Expression): Expression {
  let at = unwrapped(node);
  while (isTypeAssertion(at)) at = unwrapped(at.expression);
  return at;
}

/** What a whole constant alias names, at its original expression. */
function constantValue(node: Expression): Expression {
  const seen = new Set<Node>();
  let value = bare(node);
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const initializer = constantInitializer(value);
    if (initializer === undefined) break;
    value = bare(initializer);
  }
  return value;
}

/**
 * What the code inserts into the native forms `receiver` may be, through either branch it may
 * select and its lexical aliases, including insertions made on a construction itself, as through
 * `(form = new FormData()).append(…)`.
 */
function formOf(receiver: Expression): Form {
  const index = indexOf(bare(receiver).getSourceFile());
  const values = possibleValues(receiver);
  const roots = values.flatMap((at) =>
    isNewExpression(at) ? (index.holders.get(at) ?? []) : identifierRoots(at),
  );
  const bindings = aliasesOf(roots, index);
  const constructions = [
    ...values.filter((at) => isNewExpression(at)),
    ...[...index.holders]
      .filter(([, holders]) => holders.some((each) => bindings.has(each)))
      .map(([construction]) => construction),
  ];
  const nodes = [...bindings, ...constructions];
  const onConstructions = constructions.flatMap((each) => index.constructed.get(each) ?? []);
  if ([...bindings].every((each) => !index.native.has(each)))
    return { inserted: onConstructions, nodes };
  const inserted = [...bindings].flatMap((each) => index.inserts.get(each) ?? []);
  return { inserted: [...inserted, ...onConstructions], nodes };
}

/** The binding a receiver names whole, where it is a name. */
function identifierRoots(at: Expression): readonly FrameBinding[] {
  const binding = isIdentifier(at) ? wholeBinding(at) : undefined;
  return binding === undefined ? [] : [binding];
}

/** Every binding a whole initializer or assignment joins to `roots`, either way. */
function aliasesOf(roots: readonly FrameBinding[], index: FormIndex): ReadonlySet<FrameBinding> {
  const found = new Set(roots);
  const pending = [...roots];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const linked = index.links.get(next);
    if (linked === undefined) continue;
    for (const other of linked) {
      if (found.has(other)) continue;
      found.add(other);
      pending.push(other);
    }
  }
  return found;
}

/** The variable or parameter a name reads whole, not a member a pattern takes. */
function wholeBinding(name: Identifier): FrameBinding | undefined {
  const selected = frameBindingOf(name);
  return selected === undefined || selected.keys.length > 0 ? undefined : selected.binding;
}

/** The file's bindings, read once. */
function indexOf(file: SourceFile): FormIndex {
  const kept = INDEXES.get(file);
  if (kept !== undefined) return kept;
  const index: FormIndex = {
    links: new Map(),
    holders: new Map(),
    native: new Set(),
    inserts: new Map(),
    constructed: new Map(),
  };
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    indexed(node, index);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  INDEXES.set(file, index);
  return index;
}

/** A declaration's or an assignment's value, or an insertion, of what `node` is. */
function indexed(node: Node, index: FormIndex): void {
  if (
    (isVariableDeclaration(node) || isParameterDeclaration(node)) &&
    isIdentifier(node.name) &&
    node.initializer !== undefined
  ) {
    given(node, node.initializer, index);
    return;
  }
  if (isBinaryExpression(node) && ASSIGNMENTS.has(node.operatorToken.kind)) {
    const target = unwrapped(node.left);
    const binding = isIdentifier(target) ? wholeBinding(target) : undefined;
    if (binding !== undefined) given(binding, node.right, index);
    return;
  }
  if (!isCallExpression(node)) return;
  const insertion = directInsertion(node) ?? borrowedInsertion(node);
  if (insertion !== undefined) recordInsertion(insertion, index);
}

/** An insertion joins every whole binding its receiver may name, or a construction it calls on. */
function recordInsertion(insertion: Insertion, index: FormIndex): void {
  for (const target of possibleValues(insertion.receiver)) {
    if (isNewExpression(target) && framedNativeConstructor(target.expression, FORMS)) {
      index.constructed.set(target, [
        ...(index.constructed.get(target) ?? []),
        ...insertion.values,
      ]);
      continue;
    }
    const binding = isIdentifier(target) ? wholeBinding(target) : undefined;
    if (binding !== undefined)
      index.inserts.set(binding, [...(index.inserts.get(binding) ?? []), ...insertion.values]);
  }
}

/** A native construction a binding is given, and the bindings whose whole value it is given. */
function given(binding: FrameBinding, value: Expression, index: FormIndex): void {
  for (const each of possibleValues(value)) {
    if (isNewExpression(each) && framedNativeConstructor(each.expression, FORMS)) {
      index.native.add(binding);
      index.holders.set(each, [...(index.holders.get(each) ?? []), binding]);
      continue;
    }
    const other = isIdentifier(each) ? wholeBinding(each) : undefined;
    if (other === undefined || other === binding) continue;
    index.links.set(binding, new Set([...(index.links.get(binding) ?? []), other]));
    index.links.set(other, new Set([...(index.links.get(other) ?? []), binding]));
  }
}

/** What `value` may answer: either branch or operand, a comma's or an assignment's last. */
function possibleValues(value: Expression): readonly Expression[] {
  const found: Expression[] = [];
  const pending = [value];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const at = bare(next);
    if (isConditionalExpression(at)) pending.push(at.whenTrue, at.whenFalse);
    else if (isBinaryExpression(at) && EITHER.has(at.operatorToken.kind))
      pending.push(at.left, at.right);
    else if (isBinaryExpression(at) && LAST.has(at.operatorToken.kind)) pending.push(at.right);
    else found.push(at);
  }
  return found;
}

/** The receiver an `append` or `set` call inserts into, and what it inserts. */
interface Insertion {
  readonly receiver: Expression;
  readonly values: readonly Inserted[];
}

/** `form.append(name, value)` and `set`, by name or by a written key. */
function directInsertion(call: CallExpression): Insertion | undefined {
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  return INSERTS.has(frameMemberName(member) ?? '')
    ? { receiver: member.expression, values: insertedValues(call, call.arguments, undefined) }
    : undefined;
}

/** An `append` or `set` that `call`, `apply` or `Reflect.apply` calls of a receiver. */
function borrowedInsertion(call: CallExpression): Insertion | undefined {
  const parts = borrowedParts(call);
  if (parts === undefined || !insertingMethod(parts.method)) return undefined;
  const args =
    parts.args ?? (parts.list === undefined ? undefined : framedAppliedArguments(call, parts.list));
  return { receiver: parts.receiver, values: insertedValues(call, args, parts.list) };
}

/** A method a call borrows, the receiver it gives it, and its arguments or their list. */
interface Borrowed {
  readonly method: Expression;
  readonly receiver: Expression;
  readonly args: readonly Expression[] | undefined;
  readonly list: Expression | undefined;
}

/** The method, receiver and arguments of a `call`, an `apply` or a `Reflect.apply`. */
function borrowedParts(call: CallExpression): Borrowed | undefined {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const [method, receiver, list] = call.arguments;
    return method === undefined ||
      receiver === undefined ||
      list === undefined ||
      [method, receiver, list].some((each) => isSpreadElement(each))
      ? undefined
      : { method, receiver, args: undefined, list };
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const wrapper = frameMemberName(callee);
  const [receiver, list] = call.arguments;
  if (receiver === undefined || isSpreadElement(receiver)) return undefined;
  if (wrapper === 'call')
    return { method: callee.expression, receiver, args: call.arguments.slice(1), list: undefined };
  return wrapper !== 'apply' || list === undefined || isSpreadElement(list)
    ? undefined
    : { method: callee.expression, receiver, args: undefined, list };
}

/** Native `FormData.prototype.append` or `set`, or a method of either name read off any value. */
function insertingMethod(method: Expression): boolean {
  const value = unwrapped(method);
  if (framedNativeConstructor(value, NATIVE_INSERTS)) return true;
  return (
    (isPropertyAccessExpression(value) || isElementAccessExpression(value)) &&
    INSERTS.has(frameMemberName(value) ?? '')
  );
}

/** The value an insertion gives, unless a written text file name makes a new File of it. */
function insertedValues(
  call: CallExpression,
  args: readonly Expression[] | undefined,
  applied: Expression | undefined,
): readonly Inserted[] {
  if (args === undefined) return applied === undefined ? [] : [{ value: applied, whole: true }];
  const prefix = framedArgumentPrefix(call, args, ENTRY.filename);
  if (prefix.unknown)
    return args.map((each) => {
      return isSpreadElement(each)
        ? { value: each.expression, whole: true }
        : { value: each, whole: false };
    });
  const [, value, filename] = prefix.values;
  if (value === undefined || (filename !== undefined && writtenText(filename))) return [];
  return [{ value, whole: false }];
}

/** Whether `node` is text the code writes: a file name, which is never `undefined`. */
function writtenText(node: Expression): boolean {
  const value = unwrapped(node);
  return (
    isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value) || isTemplateExpression(value)
  );
}
