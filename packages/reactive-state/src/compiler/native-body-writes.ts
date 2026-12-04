import { type Expression, isExpression, isNewExpression, type Node } from 'typescript/ast';

import { handedBodies } from './body-streams.ts';
import { clonedBodyStream, constructedBodyMayChange } from './clone-body-streams.ts';
import { decodeReadOf, prototypeDecode } from './decode-reads.ts';
import {
  heldNative,
  makesDecoder,
  mayStream,
  possibleDecoderClass,
  possibleDecoderSubclass,
  pristineDecoder,
  pristineProgram,
  type ProgramReading,
} from './decoder-streams.ts';
import type { Invocation } from './method-invocations.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import {
  nativeBodyOwner,
  nativeBodyStreamReceiver,
  nativeBorrowedReader,
  nativeReaderFactory,
} from './native-reader-sources.ts';
import {
  nativeWriterConstruction,
  nativeWriterFactory,
  nativeWriterInvocation,
} from './native-writer-sources.ts';

/**
 * Native methods that change the receiver a construction or a factory made, as Node 24 and workerd
 * run them: Body consumption sets a Request's or a Response's `bodyUsed`; a TextDecoder's `decode`
 * asked to stream keeps an incomplete sequence's bytes, and that it has seen a byte order mark, for
 * the next call, which a decode that does not stream flushes — a write too, of a decoder the code
 * does not show never streamed into (`decoder-streams.ts`).
 */

const CONSUMERS = new Set(['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text']);
const BODIES = new Set(['Request', 'Response']);
/**
 * The platform's factories whose answer has a body to consume, in Node 24 and workerd alike:
 * `Response.json`. `Response.redirect` and `Response.error` answer a response of no body, whose
 * consumers leave `bodyUsed` false; `Request` has no factory.
 */
const FACTORIES = new Set(['Response.json']);
const PROTOTYPE_PATH = { parts: 3 } as const;

type Methods = ReadonlyMap<string, readonly Node[]>;

/** What the receiver lookup reports of each selected receiver a construction or a call makes. */
interface Made {
  readonly constructed: (made: Expression) => void;
  readonly called: (callee: Expression) => void;
  readonly selected: (receiver: Expression) => void;
}

/**
 * A selected native construction or factory answer whose `method`, called at `call`, changes it,
 * without inventing returned-holder origins: a decoder another module reaches is shown never
 * streamed into where no code of the program `reading` registered may stream into it
 * (`pristineProgram`).
 */
export function nativeMethodSources(
  method: string,
  call: Invocation,
  reading: ProgramReading,
  read: (made: Made) => Methods,
): { readonly methods: Methods; readonly changes: boolean } {
  let changes = false;
  const methods = read({
    constructed: (made) => {
      changes ||= nativeWriterConstruction(made, method);
      changes ||=
        method === 'clone'
          ? clonedBodyStream(made, reading)
          : changesConstructed(made, method, call, () => pristineProgram(reading));
    },
    called: (callee) => {
      changes ||= nativeWriterFactory(callee, method);
      changes ||= nativeReaderFactory(callee, method);
      changes ||=
        method === 'clone'
          ? clonedBodyStream(callee, reading)
          : CONSUMERS.has(method) &&
            FACTORIES.has(nativeCallableSource(callee).path?.join('.') ?? '');
    },
    selected: (receiver) => {
      changes ||=
        isNewExpression(receiver) &&
        method === 'decode' &&
        possibleDecoderSubclass(receiver.expression) &&
        (mayStream(call) || !pristineDecoder(receiver));
      changes ||= CONSUMERS.has(method) && nativeBodyOwner(receiver, method);
      changes ||= nativeBodyStreamReceiver(receiver, method);
      changes ||= nativeBorrowedReader(receiver, method);
      changes ||= nativeWriterInvocation(receiver, method);
    },
  });
  return { methods, changes };
}

/**
 * Whether `method`, called at `call` on `receiver`, changes the native object the code shows it
 * holds through the constants it is declared by: a body it consumes, a decoder it streams into, or
 * flushes where only the module's own whole decodes are shown to reach it (`pristineDecoder`).
 */
export function changesKept(method: string, call: Invocation, receiver: Expression): boolean {
  if (CONSUMERS.has(method) && nativeBodyOwner(receiver, method)) return true;
  const held = heldNative(receiver);
  if (held === undefined) return false;
  if (method === 'clone') return clonedBodyStream(held);
  const path = nativeCallableSource(held.expression).path;
  if (isNewExpression(held))
    return changesConstructed(held.expression, method, call, () => pristineDecoder(held));
  return CONSUMERS.has(method) && FACTORIES.has(path?.join('.') ?? '');
}

/**
 * Whether `method`, called at `call` on what an unshadowed native class at `path` made, changes it:
 * a decode that may stream, or one that does not, which flushes what a stream left, of a decoder
 * not shown never streamed into (`pristine`).
 */
function changesConstructed(
  target: Expression,
  method: string,
  call: Invocation,
  pristine: () => boolean,
): boolean {
  const path = nativeCallableSource(target).path;
  const name = path?.length === 1 ? path[0] : undefined;
  if (name !== undefined && BODIES.has(name))
    return CONSUMERS.has(method) && constructedBodyMayChange(target);
  return method === 'decode' && possibleDecoderClass(target) && (mayStream(call) || !pristine());
}

/**
 * Whether a borrowed decode — `TextDecoder.prototype.decode` called, applied or bound with an
 * explicit receiver, or what `TextDecoder.prototype` answers of a key the compile cannot read
 * (`prototypeDecode`) — writes it: always, one that may stream as a direct one does, and a whole
 * one as the flush it may be, since borrowing `decode` leaves no decoder shown never streamed into
 * (`decoder-streams.ts`).
 */
export function borrowedDecode(source: Expression): boolean {
  return (
    nativeCallableSource(source).path?.join('.') === 'TextDecoder.prototype.decode' ||
    prototypeDecode(source)
  );
}

/**
 * The decoder a module keeps that a read at `node` of what may be its `decode` writes
 * (`decodeReadOf`): `decoder[key](…)`, `decoder.decode.call(decoder, …)`, `Reflect.get(decoder,
 * key)` — taken for a decode that may stream — through the constants it is declared by.
 */
export function keptDecoderRead(node: Node): Expression | undefined {
  // A constant keeps a decoder of the module's own making alone (`heldNative`).
  if (!makesDecoder(node.getSourceFile())) return undefined;
  const read = decodeReadOf(node);
  if (read === undefined || !isExpression(read)) return undefined;
  const held = heldNative(read);
  return held !== undefined && isNewExpression(held) && possibleDecoderClass(held.expression)
    ? read
    : undefined;
}

/**
 * The `Request`s and `Response`s a module keeps whose body stream `node` hands to another body
 * (`handedBodies`): `new Response(response.body)` reads it as that one is read.
 */
export function keptHandedBodies(node: Node): readonly Expression[] {
  return handedBodies(node).filter((owner) => {
    const held = heldNative(owner);
    if (held === undefined) return false;
    const path = nativeCallableSource(held.expression).path?.join('.') ?? '';
    return isNewExpression(held)
      ? BODIES.has(path) && constructedBodyMayChange(held)
      : FACTORIES.has(path);
  });
}

/** Only Request and Response prototype consumers establish a native borrowed body write. */
export function nativeBodyCall(source: Expression): boolean {
  return nativeBodyPath(nativeCallableSource(source).path);
}

/** Only the existing native body consumer paths write a borrowed actual receiver. */
export function nativeBodyPath(path: readonly string[] | undefined): boolean {
  return (
    path?.length === PROTOTYPE_PATH.parts &&
    BODIES.has(path[0] ?? '') &&
    path[1] === 'prototype' &&
    CONSUMERS.has(path[2] ?? '')
  );
}

/** A source-known native prototype clone, forwarded with an explicit actual receiver. */
export function nativeCloneCall(source: Expression): boolean {
  return nativeClonePath(nativeCallableSource(source).path);
}

/** The existing native prototype clone path, independently of how the callable was selected. */
export function nativeClonePath(path: readonly string[] | undefined): boolean {
  return (
    path?.length === PROTOTYPE_PATH.parts &&
    BODIES.has(path[0] ?? '') &&
    path[1] === 'prototype' &&
    path[2] === 'clone'
  );
}
