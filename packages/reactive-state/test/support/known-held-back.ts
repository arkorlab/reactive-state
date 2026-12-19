import type { KnownModule } from '../../src/compiler/known-exports.ts';

/**
 * The entries read and held back from the list of known exports (`src/compiler/known-exports.ts`):
 * the code installed does not bear out the claim whole, and no compile is to be given one. A suite
 * reads them all the same, and pins why (`known-exports-held-back.test.tsx`).
 *
 * - `Slot` of `radix-ui`, the namespace of `@radix-ui/react-slot`, each member of which renders or
 *   answers what is claimed of a component. But an import of it loads the barrel of every primitive,
 *   and Node, which the authority runs in, loads `tslib.js` with it, through `react-remove-scroll`:
 *   that writes its thirty-two helpers into the global object as it loads (`known-readings-radix.ts`,
 *   `GLOBALS_IN_NODE`). They are functions that hold nothing, the same at each load, and no bundle
 *   writes them; whether the list may name it all the same is judged with its second batch.
 */
export const HELD_BACK: ReadonlyMap<string, KnownModule> = new Map<string, KnownModule>([
  ['radix-ui', { exports: { Slot: 'component' }, package: 'radix-ui', version: '1.8.4' }],
]);
