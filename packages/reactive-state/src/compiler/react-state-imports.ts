import type { Identifier } from 'typescript/ast';

import type { Modules } from './modules.ts';

const RENDER_HOOKS = [
  'useState',
  'useMemo',
  'useReducer',
  'useSyncExternalStore',
  'useCallback',
  'useContext',
] as const;
export type ReactRenderHook = (typeof RENDER_HOOKS)[number];

/** A React hook whose callback is interpreted specially while tracing an initial render. */
export function renderHookName(name: string | undefined): ReactRenderHook | undefined {
  return RENDER_HOOKS.find((hook) => hook === name);
}

export type StateOrigin = 'native' | 'other' | 'ambiguous';
// Hooks whose order matters even though the render analysis interprets no callback of theirs.
const ORDERED_HOOKS = [
  ...RENDER_HOOKS,
  'useId',
  'useEffect',
  'useRef',
  'useLayoutEffect',
  'useInsertionEffect',
  'useImperativeHandle',
  'useDebugValue',
  'useDeferredValue',
  'useTransition',
  'useOptimistic',
  'useActionState',
  'useEffectEvent',
] as const;
export type ReactHook = (typeof ORDERED_HOOKS)[number];

export function reactHookName(name: string | undefined): ReactHook | undefined {
  return ORDERED_HOOKS.find((hook) => hook === name);
}

export type HookOrigin = ReactHook | 'other' | 'ambiguous-state' | 'ambiguous-hook';
type HookReader = (name: Identifier, members: readonly string[]) => HookOrigin;

/** Each parse belongs to its compile's module resolution and export graph. */
export const renderHookImports = new WeakMap<Modules, HookReader>();
