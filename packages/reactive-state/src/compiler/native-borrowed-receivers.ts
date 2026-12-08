import type { Expression } from 'typescript/ast';

import { nativeBodyPath } from './native-body-consumers.ts';
import { nativeReceiverChanges } from './written.ts';

/** The existing native borrowed-method catalogue retains the same receiver candidates and order. */
export function importedNativeReceiverChanges(
  path: string | undefined,
  receiver: Expression,
): boolean {
  return (
    path === 'URL.prototype.pathname' ||
    path === 'TextDecoder.prototype.decode' ||
    path === 'WritableStreamDefaultWriter.prototype.write' ||
    path === 'WritableStreamDefaultWriter.prototype.close' ||
    path === 'ReadableStream.prototype.cancel' ||
    path === 'ReadableStreamDefaultReader.prototype.read' ||
    path === 'ReadableStreamDefaultReader.prototype.cancel' ||
    path === 'ReadableStreamBYOBReader.prototype.read' ||
    path === 'ReadableStreamBYOBReader.prototype.cancel' ||
    nativeBodyPath(path?.split('.')) ||
    nativeReceiverChanges(path?.split('.'), receiver)
  );
}
