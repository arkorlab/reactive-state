/** The global a framework's build defines, in its server's bundle, of the build it checked. */
export const PROPERTY_BUILD_DEFINE = '__REACTIVE_STATE_PROPERTY_BUILD__';

/** Replaced in server bundles by Next's compiler.defineServer after the adapter checks the build. */
// eslint-disable-next-line @typescript-eslint/naming-convention -- This private compiler define must match the adapter.
declare const __REACTIVE_STATE_PROPERTY_BUILD__: string | undefined;

export function verifiedPropertyBuild(build: string): boolean {
  return (
    typeof __REACTIVE_STATE_PROPERTY_BUILD__ === 'string' &&
    __REACTIVE_STATE_PROPERTY_BUILD__ === build
  );
}
