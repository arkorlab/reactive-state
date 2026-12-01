'use client';

import type { ReactNode } from 'react';

/**
 * What a shared child's cached rendering is framed in: nothing of its own — its children render as
 * they are — but a word, on the server, of each time the child is rendered into HTML, which no
 * cache of its rendering spares a request: the host counts it (`shared-children.ts`).
 */

const RENDERED = Symbol.for('arkorlab.reactive-state.shared-children.rendered');

export function SharedFrame({ children }: { readonly children?: ReactNode }): ReactNode {
  if (!('window' in globalThis)) {
    (globalThis as typeof globalThis & { [RENDERED]?: () => void })[RENDERED]?.();
  }
  return children;
}
