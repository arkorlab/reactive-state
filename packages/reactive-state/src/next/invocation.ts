/**
 * What the platform says of the request the Function was invoked with: its own headers of it, read
 * from its request context — which no visitor's header reaches, and which reading leaves a render
 * as static as it is — and so whether the request is a capture, the authority's of a shell.
 */

/** Where the platform's request context is: Vercel's name, which the runtime gives it. */
const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');
/** The platform's header of a Function's request that is a capture: no visitor sends it. */
const CAPTURE_HEADER = 'x-arkor-capture';

/** A header of the request the Function was invoked with, as the platform's request context has it. */
export function invokedWith(name: string): string | undefined {
  const context = (globalThis as Partial<Record<symbol, unknown>>)[REQUEST_CONTEXT] as
    | { readonly get?: () => { readonly headers?: Readonly<Record<string, unknown>> } | undefined }
    | undefined;
  const value = context?.get?.()?.headers?.[name];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Whether the Function was invoked for a capture: the authority's request for a shell. */
export function invokedForCapture(): boolean {
  return invokedWith(CAPTURE_HEADER) === '1';
}
