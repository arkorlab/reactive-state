import {
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type ObjectLiteralElementLike,
  type PropertyAccessExpression,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { globalPathOf, readsCodeGlobal, useOf } from './code-globals.ts';
import {
  calledAt,
  declaredValue,
  decodeReadOf,
  inertObject,
  keptConstant,
  keyOf,
} from './decode-reads.ts';
import { isPrototypeEntry, prototypeInitializer } from './exported-prototypes.ts';
import { framedPossibleSubclassChain } from './framed-constructors.ts';
import { declarationOf } from './framed-declarations.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { runsPerCall } from './kept-code.ts';
import type { Invocation } from './method-invocations.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { isScript } from './typescript.ts';
import { memberName } from './write-member-names.ts';

/**
 * What the code shows of streams into a `TextDecoder`, as Node 24 and workerd run one: a decode
 * asked to stream keeps an incomplete sequence's bytes, and that it has seen a byte order mark, for
 * the next call, and a decode that does not stream flushes them — `decoder.decode()` answers U+FFFD
 * of a kept lead byte and leaves the decoder clean. A decode that does not stream leaves a decoder
 * as it found it only where the decoder is shown never streamed into: one a constant keeps that
 * only its own decodes reach, each of which does not stream (`pristineDecoder`), or any, where no
 * code of the program may stream into a decoder but one only its own decodes reach
 * (`pristineProgram`). A read of what may be `decode` that the code does not call there
 * (`decodeReadOf`) is taken for a decode that may stream: of the whole program, and of what it is
 * read off where that may be or hold a decoder (`decoderReadHolders`).
 */

/** Where `decode` reads its options: `decode(input, { stream: true })`. */
const DECODE_OPTIONS = 1;
const DECODERS: ReadonlySet<string> = new Set(['TextDecoder']);
/** A decoder's attributes, which answer text and booleans and change nothing. */
const ATTRIBUTES: ReadonlySet<string> = new Set(['encoding', 'fatal', 'ignoreBOM']);

/** What reads the modules of a whole-program reading. */
export interface ProgramReading {
  readonly parse: (file: string) => SourceFile;
}

/** The modules of each whole-program reading (`prepareDecoderStreams`). */
const PROGRAMS = new WeakMap<ProgramReading, readonly string[]>();
/** Whether a whole-program reading may stream into a decoder, once asked. */
const PROGRAM_STREAMS = new WeakMap<ProgramReading, boolean>();
/** Whether a module may stream into a decoder, once asked. */
const MODULE_STREAMS = new WeakMap<SourceFile, boolean>();
/** Whether what a construction makes is shown never streamed into, once asked. */
const PRISTINE = new WeakMap<NewExpression, boolean>();
/** Whether a module makes a decoder more than its own decodes reach, once asked. */
const HANDS_ON = new WeakMap<SourceFile, boolean>();
/** Whether a module makes a decoder at all, once asked. */
const MAKES = new WeakMap<SourceFile, boolean>();
/** Whether any module of a whole-program reading hands a decoder on, once asked. */
const PROGRAM_HANDS_ON = new WeakMap<ProgramReading, boolean>();

/** Registers every module the application runs, which `pristineProgram` reads when it is asked. */
export function prepareDecoderStreams(files: readonly string[], reading: ProgramReading): void {
  PROGRAMS.set(reading, files);
  PROGRAM_STREAMS.delete(reading);
  PROGRAM_HANDS_ON.delete(reading);
}

/**
 * Whether no code of the program may stream into a decoder but one only its own decodes reach
 * (`streamsIn`), so that a decode that does not stream leaves any other as it found it; never of a
 * reading no whole program was registered for.
 */
export function pristineProgram(reading: ProgramReading): boolean {
  const files = PROGRAMS.get(reading);
  if (files === undefined) return false;
  let streams = PROGRAM_STREAMS.get(reading);
  if (streams === undefined) {
    streams = files.some((file) => isScript(file) && streamsIn(reading.parse(file)));
    PROGRAM_STREAMS.set(reading, streams);
  }
  return !streams;
}

/**
 * Whether the decoder `made` makes is shown never streamed into: a constant keeps it that only its
 * own decodes reach, none of which may stream (`confined`).
 */
export function pristineDecoder(made: NewExpression): boolean {
  let pristine = PRISTINE.get(made);
  if (pristine === undefined) {
    pristine = confined(made, true);
    PRISTINE.set(made, pristine);
  }
  return pristine;
}

/** The construction or the call `receiver` holds, through the constants it is declared by. */
export function heldNative(receiver: Expression): CallExpression | NewExpression | undefined {
  const value = declaredValue(receiver);
  return isNewExpression(value) || isCallExpression(value) ? value : undefined;
}

/**
 * Of what a read of a possible `decode` at `node` reads it off (`decodeReadOf`), where it runs each
 * time a function is called, the holders `holders` finds of another module's that may hold a
 * decoder: of a module that makes one more than its own decodes reach (`handsOnDecoder`).
 */
export function decoderReadHolders<Holder extends { readonly holder: string }>(
  node: Node,
  holders: (value: Expression) => readonly Holder[],
  reading: ProgramReading,
): readonly Holder[] {
  if (!programHandsOn(reading)) return [];
  const read = decodeReadOf(node);
  if (read === undefined || !isExpression(read) || !runsPerCall(node)) return [];
  return holders(read).filter(
    (each) => isScript(each.holder) && handsOnDecoder(reading.parse(each.holder)),
  );
}

/** Whether a module of the whole program `reading` registered hands a decoder on; any, of none. */
function programHandsOn(reading: ProgramReading): boolean {
  const files = PROGRAMS.get(reading);
  if (files === undefined) return true;
  let hands = PROGRAM_HANDS_ON.get(reading);
  if (hands === undefined) {
    hands = files.some((file) => isScript(file) && handsOnDecoder(reading.parse(file)));
    PROGRAM_HANDS_ON.set(reading, hands);
  }
  return hands;
}

/** Whether `source` makes a `TextDecoder`, which a constant of its own may then keep. */
export function makesDecoder(source: SourceFile): boolean {
  const known = MAKES.get(source);
  if (known !== undefined) return known;
  let makes = false;
  const visit = (node: Node): void => {
    if (makes || isTypeOnly(node)) return;
    makes = isNewExpression(node) && decoderClass(node.expression);
    node.forEachChild(visit);
  };
  source.forEachChild(visit);
  MAKES.set(source, makes);
  return makes;
}

/** A native decoder known by its exact global constructor. */
function decoderClass(callee: Expression): boolean {
  let target = callee;
  const seen = new Set<Expression>();
  while (!seen.has(target)) {
    seen.add(target);
    if (nativeCallableSource(target).path?.join('.') === 'TextDecoder') return true;
    const source = framedQuietSource(target);
    if (source === undefined || !isCallExpression(source)) return false;
    const bound = boundCallOf({ expression: source });
    if (bound === undefined) return false;
    target = bound.source;
    if (possibleDecoderSubclass(target)) return true;
  }
  return false;
}

/** A source-known subclass can preserve native decoder state even if members are replaced. */
export function possibleDecoderSubclass(callee: Expression): boolean {
  return framedPossibleSubclassChain(callee, DECODERS) !== undefined;
}

/** A native decoder or source-known subclass may retain native decoder state. */
export function possibleDecoderClass(callee: Expression): boolean {
  return decoderClass(callee) || framedPossibleSubclassChain(callee, DECODERS) !== undefined;
}

/** Whether a decode's options may ask it to stream: given, and not written to leave `stream` falsy. */
export function mayStream(call: Invocation): boolean {
  if (!isCallExpression(call)) return true;
  return nativeArgumentAt(call, call.arguments, DECODE_OPTIONS).some(
    (options) => !writtenQuiet(options),
  );
}

/**
 * Options written in place whose `stream` stays falsy, which a decode reads of them or of their
 * prototype: none, or `stream: false`, and nothing spread or computed; of no `stream` of their own,
 * a prototype a `__proto__` entry writes is read in turn — `null`, or options so written —
 * `{ __proto__: { stream: true } }` streaming.
 */
function writtenQuiet(options: Expression): boolean {
  const value = unwrapped(options);
  if (!isObjectLiteralExpression(value)) return false;
  let own = false;
  for (const member of value.properties) {
    if (isPrototypeEntry(member)) continue;
    if (!quietMember(member)) return false;
    own ||= !isSpreadAssignment(member) && memberName(member.name) === 'stream';
  }
  const prototype = prototypeInitializer(value);
  return (
    own ||
    prototype === undefined ||
    unwrapped(prototype).kind === SyntaxKind.NullKeyword ||
    writtenQuiet(prototype)
  );
}

/** A member that names another key than `stream`, or gives it `false`. */
function quietMember(member: ObjectLiteralElementLike): boolean {
  if (isSpreadAssignment(member)) return false;
  const key = memberName(member.name);
  if (key !== 'stream') return key !== undefined;
  return (
    isPropertyAssignment(member) && unwrapped(member.initializer).kind === SyntaxKind.FalseKeyword
  );
}

/**
 * Whether `source` may stream into a decoder but one only its own decodes reach: a call of `decode`
 * of options that may ask it to stream, on what is not such a decoder (`confined`); a read of what
 * may be `decode` that it does not call there (`decodeReadOf`) — borrowed, applied or bound,
 * `TextDecoder.prototype.decode.call(…)`, taken apart, read by a key the compile cannot read off
 * anything — whose calls the compile does not follow; `decode` named as text; or what makes code
 * of text, `eval`, `Function` (`readsCodeGlobal`), which may stream into any. What runs in the
 * browser alone streams into the browser's own decoders.
 */
function streamsIn(source: SourceFile): boolean {
  const known = MODULE_STREAMS.get(source);
  if (known !== undefined) return known;
  const skips = browserOnlyIn(source);
  let streams = false;
  const visit = (node: Node): void => {
    if (streams || skips(node) || isTypeOnly(node)) return;
    streams = streamsAt(node);
    node.forEachChild(visit);
  };
  source.forEachChild(visit);
  MODULE_STREAMS.set(source, streams);
  return streams;
}

/** What `streamsIn` reads of one node. */
function streamsAt(node: Node): boolean {
  if (readsCodeGlobal(node)) return true;
  const read = decodeReadOf(node);
  if (read !== undefined && !inertObject(read)) return true;
  if (isCallExpression(node)) return streamedCall(node);
  if (!isStringLiteral(node) && !isNoSubstitutionTemplateLiteral(node)) return false;
  const { at, parent } = useOf(node);
  return (
    node.text === 'decode' &&
    !(isElementAccessExpression(parent) && parent.argumentExpression === at)
  );
}

/** Whether `call` calls `decode` of options that may stream, on what is not a confined decoder. */
function streamedCall(call: CallExpression): boolean {
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  if (keyOf(callee) !== 'decode' || !mayStream(call)) return false;
  const made = heldNative(callee.expression);
  return made === undefined || !isNewExpression(made) || !confined(made, false);
}

/**
 * Whether `source` makes a decoder more than its own decodes may reach — not one made where it is
 * used or kept by a constant to itself (`confined`) — or hands `TextDecoder` on, `class Lines
 * extends TextDecoder {}`, `Reflect.construct(TextDecoder, [])`: whose values may hold a decoder.
 */
function handsOnDecoder(source: SourceFile): boolean {
  const known = HANDS_ON.get(source);
  if (known !== undefined) return known;
  let hands = false;
  const visit = (node: Node): void => {
    if (hands || isTypeOnly(node)) return;
    hands = handedAt(node);
    node.forEachChild(visit);
  };
  source.forEachChild(visit);
  HANDS_ON.set(source, hands);
  return hands;
}

/** What `handsOnDecoder` reads of one node. */
function handedAt(node: Node): boolean {
  if (isNewExpression(node)) return decoderClass(node.expression) && !confined(node, false);
  if (!mayNameDecoder(node) || globalPathOf(node)?.join('.') !== 'TextDecoder') return false;
  const { at, parent } = useOf(node);
  return !(
    (isNewExpression(parent) ||
      isPropertyAccessExpression(parent) ||
      isElementAccessExpression(parent)) &&
    parent.expression === at
  );
}

/** Whether `node` may read the global `TextDecoder`: by that name, or by a key in brackets. */
function mayNameDecoder(node: Node): boolean {
  if (isIdentifier(node)) return node.text === 'TextDecoder';
  if (isPropertyAccessExpression(node)) return node.name.text === 'TextDecoder';
  return isElementAccessExpression(node);
}

/**
 * Whether only its own decodes reach what `made` makes — none that may stream, where `quiet`: made
 * where it is used, `new TextDecoder().decode(…)`, or kept by a constant the module does not
 * export, each read of which reads an attribute or calls `decode` and hands it nowhere else.
 */
function confined(made: NewExpression, quiet: boolean): boolean {
  const { at, parent } = useOf(made);
  if (isPropertyAccessExpression(parent) || isElementAccessExpression(parent))
    return parent.expression === at && memberUse(parent, quiet);
  // An expression a declaration holds is its initializer.
  if (!isVariableDeclaration(parent) || !keptConstant(parent)) return false;
  const declared = parent.name;
  if (!isIdentifier(declared)) return false;
  let kept = true;
  const visit = (node: Node): void => {
    if (!kept || isTypeOnly(node)) return;
    if (
      node !== declared &&
      isIdentifier(node) &&
      node.text === declared.text &&
      readsBinding(node)
    ) {
      // A read of the name the compile resolves to no other binding is taken for the constant's.
      const binding = declarationOf(node);
      if (binding === undefined || binding === parent) kept = readMember(node, quiet);
    }
    node.forEachChild(visit);
  };
  made.getSourceFile().forEachChild(visit);
  return kept;
}

/** Whether `read` is read for a member of what it holds alone (`memberUse`). */
function readMember(read: Identifier, quiet: boolean): boolean {
  const { at, parent } = useOf(read);
  return (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at &&
    memberUse(parent, quiet)
  );
}

/** An attribute read, or a call of `decode` — of options that cannot stream, where `quiet`. */
function memberUse(
  access: PropertyAccessExpression | ElementAccessExpression,
  quiet: boolean,
): boolean {
  const key = keyOf(access);
  if (key !== undefined && ATTRIBUTES.has(key)) return true;
  const call = calledAt(access);
  return key === 'decode' && call !== undefined && !(quiet && mayStream(call));
}
