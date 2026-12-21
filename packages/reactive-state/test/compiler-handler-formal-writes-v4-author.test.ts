import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly body: string;
  readonly changed: boolean;
  readonly expectedPrivate?: boolean;
  /** Modules beside the holder and the store, by their path in `src`. */
  readonly modules?: readonly (readonly [string, string])[];
  /** The store's imports beside the holder's. */
  readonly imports?: readonly string[];
  /** Imports the board's layout adds, which reach a module the native run never loads. */
  readonly layoutImports?: readonly string[];
}

const FRESH = "const fresh=Object.assign(()=>{}, {current:'fresh',primitive:'fixed'});";

/** A handler another module declares, which writes what the store last handed `setLast`. */
const CALLBACKS =
  "let last = ''; export function setLast(id: string) { last = id; } export function remember(reason: { current: string }) { reason.current = last; }";
const IMPORTED = {
  modules: [['viewer-callbacks.ts', CALLBACKS]],
  imports: ["import { remember, setLast } from '@/viewer-callbacks';"],
} as const;
/** A handler that writes what it is handed, and a hook that hands it the holder in an effect alone. */
const STAMP =
  "export function stamp(reason: { current: string }): void { reason.current = 'stamped'; }";
const EFFECT_LOCAL = `import { useEffect } from 'react'; import { holder } from '@/viewer-holder'; ${STAMP} export function useStamp(): void { useEffect(() => { void Promise.resolve(holder).then(stamp); }, []); }`;
const EFFECT_IMPORTED =
  "import { useEffect } from 'react'; import { holder } from '@/viewer-holder'; import { stamp } from '@/viewer-stamp'; export function useStamp(): void { useEffect(() => { void Promise.resolve(holder).then(stamp); }, []); }";
/** The same hand-off on the server, in a helper the store calls. */
const SERVER_HANDOFF =
  "import { holder } from '@/viewer-holder'; import { remember } from '@/viewer-callbacks'; export function rememberHolder(): Promise<void> { return Promise.resolve(holder).then(remember); }";
const REEXPORTED = {
  modules: [
    ['viewer-callbacks.ts', CALLBACKS],
    ['viewer-barrel.ts', "export { remember, setLast } from '@/viewer-callbacks';"],
  ],
  imports: ["import { remember, setLast } from '@/viewer-barrel';"],
} as const;

/** A Client Component whose effect, which runs in the browser alone, hands `remember` the holder. */
const BROWSER_EFFECT = [
  'components/viewer-effect.tsx',
  [
    "'use client';",
    "import { useEffect } from 'react';",
    "import { holder } from '@/viewer-holder';",
    "import { remember } from '@/viewer-callbacks';",
    'export default function ViewerEffect() { useEffect(() => { void Promise.reject(holder).catch(remember); }, []); return null; }',
  ].join('\n'),
] as const;

/** A module whose `install` gives what it is handed a `current` setter writing the `inner` it keeps. */
const INSTALLER = {
  modules: [
    [
      'viewer-installer.ts',
      "export function install(target: object) { Object.defineProperty(target, 'current', { set(value: string) { (this as { inner: { current: string } }).inner.current = value; } }); }",
    ],
  ],
  imports: ["import { install } from '@/viewer-installer';"],
} as const;

/** A module whose own code gives every ordinary object a `reviewSetter` that writes its `inner`. */
const PATCHED = {
  modules: [
    [
      'viewer-patch.ts',
      "Object.defineProperty(Object.prototype, 'reviewSetter', { configurable: true, set(value: string) { this.inner.current = value; } });",
    ],
  ],
  imports: ["import '@/viewer-patch';"],
} as const;

/** The same setter, installed through the legacy `__defineSetter__`. */
const LEGACY_PATCHED = {
  modules: [
    [
      'viewer-patch.ts',
      "(Object.prototype as any).__defineSetter__('reviewSetter', function (this: { inner: { current: string } }, value: string) { this.inner.current = value; });",
    ],
  ],
  imports: ["import '@/viewer-patch';"],
} as const;

/** The same setter, installed on what a reflected read answers, a target the compile cannot read. */
const REFLECTED_PATCHED = {
  modules: [
    [
      'viewer-patch.ts',
      "const proto = Reflect.get(Object, 'prototype') as object; Object.defineProperty(proto, 'reviewSetter', { configurable: true, set(value: string) { (this as { inner: { current: string } }).inner.current = value; } });",
    ],
  ],
  imports: ["import '@/viewer-patch';"],
} as const;

/** A module whose `reviewSetter`, on `Object.prototype` or `Array.prototype`, writes element `0`. */
function elementPatched(holder: 'Array' | 'Object') {
  return {
    modules: [
      [
        'viewer-patch.ts',
        `Object.defineProperty(${holder}.prototype, 'reviewSetter', { configurable: true, set(value: string) { this[0].current = value; } });`,
      ],
    ],
    imports: ["import '@/viewer-patch';"],
  } as const;
}

/** A page that renders the effect's component, so the application runs its module. */
const EFFECT_PAGE = [
  'app/effect/page.tsx',
  "import ViewerEffect from '@/components/viewer-effect';\nexport default function Page() { return ViewerEffect(); }",
] as const;

/** `items.map` handed `Boolean`, whose `call` is then given the global object. */
const BOOLEAN_CALLBACK =
  'items.map(Boolean);(globalThis as any).lastViewer=id;Boolean.call(globalThis,1);const {...copy}={inner:holder};Object.assign(copy,{current:id});';

/** A write through a native continuation handler's formal writes each input its slot is handed. */
const CASES: readonly Case[] = [
  {
    name: 'reported',
    body: 'await Promise.reject(holder).catch((reason)=>{reason.current=id;});',
    changed: true,
  },
  {
    name: 'then-rejection-formal',
    body: 'await Promise.reject(holder).then(undefined,(reason)=>{reason.current=id;});',
    changed: true,
  },
  {
    name: 'saved-rejected-promise',
    body: 'const pending=Promise.reject(holder);await pending.catch((reason)=>{reason.current=id;});',
    changed: true,
  },
  {
    name: 'unawaited-catch',
    body: 'void Promise.reject(holder).catch((reason)=>{reason.current=id;});',
    changed: true,
  },
  {
    name: 'handler-reject-omitted-hop',
    body: 'await Promise.resolve(0).then(()=>Promise.reject(holder)).then().catch((reason)=>{reason.current=id;});',
    changed: true,
  },
  {
    name: 'rejection-formal-alias',
    body: 'await Promise.reject(holder).catch((reason)=>{const box=reason;box.current=id;});',
    changed: true,
  },
  {
    name: 'rejection-formal-member',
    body: 'await Promise.reject({box:holder}).catch((reason)=>{reason.box.current=id;});',
    changed: true,
  },
  {
    name: 'rejection-body-destructured',
    body: 'await Promise.reject({box:holder}).catch((reason)=>{const {box}=reason;box.current=id;});',
    changed: true,
  },
  {
    name: 'rejection-formal-destructured',
    body: 'await Promise.reject({box:holder}).catch(({box})=>{box.current=id;});',
    changed: true,
  },
  {
    name: 'rejection-object-assign',
    body: 'await Promise.reject(holder).catch((reason)=>{Object.assign(reason,{current:id});});',
    changed: true,
  },
  {
    name: 'rejection-nested-closure',
    body: 'await Promise.reject(holder).catch((reason)=>{[0].forEach(()=>{reason.current=id;});});',
    changed: true,
  },
  {
    name: 'const-catch-handler',
    body: 'const remember=(reason:typeof holder)=>{reason.current=id;};await Promise.reject(holder).catch(remember);',
    changed: true,
  },
  {
    name: 'declared-catch-handler',
    body: 'function remember(reason:typeof holder){reason.current=id;}await Promise.reject(holder).catch(remember);',
    changed: true,
  },
  {
    name: 'method-catch-handler',
    body: 'const store={remember(reason:typeof holder){reason.current=id;}};await Promise.reject(holder).catch(store.remember);',
    changed: true,
  },
  {
    name: 'conditional-catch-handler',
    body: 'const remember=(reason:typeof holder)=>{reason.current=id;};const skip=()=>{};await Promise.reject(holder).catch(id.length>0?remember:skip);',
    changed: true,
  },
  {
    name: 'this-typed-catch-handler',
    body: 'await Promise.reject(holder).catch(function(this:unknown,reason:typeof holder){reason.current=id;});',
    changed: true,
  },
  {
    name: 'defaulted-rejection-formal',
    body: `${FRESH}await Promise.reject(holder).catch((reason:typeof holder=fresh)=>{reason.current=id;});`,
    changed: true,
  },
  {
    name: 'then-fulfillment-formal',
    body: 'await Promise.resolve(holder).then((value)=>{value.current=id;});',
    changed: true,
  },
  {
    name: 'then-both-formals-resolved',
    body: 'await Promise.resolve(holder).then((value)=>{value.current=id;},(reason)=>{void reason;});',
    changed: true,
  },
  {
    name: 'then-both-formals-rejected',
    body: 'await Promise.reject(holder).then((value:typeof holder)=>{void value;},(reason)=>{reason.current=id;});',
    changed: true,
  },
  {
    name: 'unawaited-then',
    body: 'void Promise.resolve(holder).then((value)=>{value.current=id;});',
    changed: true,
  },
  {
    name: 'const-then-handler',
    body: 'const remember=(value:typeof holder)=>{value.current=id;};await Promise.resolve(holder).then(remember);',
    changed: true,
  },
  {
    name: 'declared-then-handler',
    body: 'function remember(value:typeof holder){value.current=id;}await Promise.resolve(holder).then(remember);',
    changed: true,
  },
  {
    name: 'element-access-then',
    body: "await Promise.resolve(holder)['then']((value)=>{value.current=id;});",
    changed: true,
  },
  {
    name: 'omitted-then-hop',
    body: 'await Promise.resolve(holder).then().then((value)=>{value.current=id;});',
    changed: true,
  },
  {
    name: 'nested-resolve-then',
    body: 'await Promise.resolve(Promise.resolve(holder)).then((value)=>{value.current=id;});',
    changed: true,
  },
  {
    name: 'fulfillment-destructured',
    body: 'await Promise.resolve({box:holder}).then(({box})=>{box.current=id;});',
    changed: true,
  },
  {
    name: 'fulfillment-array-pattern',
    body: 'await Promise.resolve([holder] as const).then(([first])=>{first.current=id;});',
    changed: true,
  },
  {
    name: 'async-fulfillment-handler',
    body: 'await Promise.resolve(holder).then(async(value)=>{await null;value.current=id;});',
    changed: true,
  },
  {
    name: 'escaped-fulfillment-formal',
    body: 'let saved:typeof holder|undefined;await Promise.resolve(holder).then((value)=>{saved=value;});if(saved!==undefined)saved.current=id;',
    changed: true,
  },
  {
    name: 'rest-formal',
    body: 'await Promise.reject(holder).catch((...args:(typeof holder)[])=>{args[0].current=id;});',
    changed: true,
  },
  {
    name: 'destructured-rest',
    body: 'await Promise.reject(holder).catch((...[reason]:(typeof holder)[])=>{reason.current=id;});',
    changed: true,
  },
  {
    name: 'object-rest-child',
    body: 'await Promise.reject({box:holder}).catch(({...copy}:{box:typeof holder})=>{copy.box.current=id;});',
    changed: true,
  },
  {
    name: 'rest-formal-element-returned',
    body: 'const result=await Promise.resolve(holder).then((...[reason]:(typeof holder)[])=>reason);result.current=id;',
    changed: true,
  },
  {
    name: 'rest-formal-array-rest-returned',
    body: 'const result=await Promise.resolve(holder).then((...[...items]:(typeof holder)[])=>items[0]);result.current=id;',
    changed: true,
  },
  {
    name: 'rest-formal-member-returned',
    body: 'const result=await Promise.resolve({box:holder}).then((...[{box}]:{box:typeof holder}[])=>box);result.current=id;',
    changed: true,
  },
  {
    name: 'rest-formal-object-rest-child-returned',
    body: 'const result=await Promise.resolve({box:holder}).then((...[{...copy}]:{box:typeof holder}[])=>copy.box);result.current=id;',
    changed: true,
  },
  {
    name: 'server-handler-handoff',
    body: 'setLast(id);await rememberHolder();',
    changed: true,
    modules: [
      ['viewer-callbacks.ts', CALLBACKS],
      ['viewer-handoff.ts', SERVER_HANDOFF],
    ],
    imports: [
      "import { setLast } from '@/viewer-callbacks';",
      "import { rememberHolder } from '@/viewer-handoff';",
    ],
  },
  {
    name: 'imported-handler',
    body: 'setLast(id);await Promise.reject(holder).catch(remember);',
    changed: true,
    ...IMPORTED,
  },
  {
    name: 'imported-fulfillment-handler',
    body: 'setLast(id);await Promise.resolve(holder).then(remember);',
    changed: true,
    ...IMPORTED,
  },
  {
    name: 're-exported-handler',
    body: 'setLast(id);await Promise.reject(holder).catch(remember);',
    changed: true,
    ...REEXPORTED,
  },
  {
    name: 'namespace-handler',
    body: 'callbacks.setLast(id);await Promise.reject(holder).catch(callbacks.remember);',
    changed: true,
    modules: IMPORTED.modules,
    imports: ["import * as callbacks from '@/viewer-callbacks';"],
  },
  {
    name: 'imported-handler-relative',
    body: 'setLast(id);await Promise.reject(near).catch(remember);',
    changed: true,
    modules: [['lib/viewer-callbacks.ts', CALLBACKS]],
    imports: [
      "import { remember, setLast } from '@/lib/viewer-callbacks';",
      "import { holder as near } from './viewer-holder';",
    ],
  },
  {
    name: 'fresh-rejection',
    body: `${FRESH}await Promise.reject(fresh).catch((reason)=>{reason.current=id;});`,
    changed: false,
  },
  {
    name: 'fresh-fulfillment',
    body: `${FRESH}await Promise.resolve(fresh).then((value)=>{value.current=id;});`,
    changed: false,
  },
  {
    // Known precision gap: main's handed-formal tracking reads a `then`, `catch` or `finally`
    // callback as called with what the receiver holds (`CALLED_BY_METHOD`), whichever slot the
    // callback fills and whatever member its pattern selects; the lineage's slot-aware reading
    // proved this row quiet.
    name: 'fresh-member',
    body: `${FRESH}await Promise.resolve({box:holder,other:fresh}).then(({other:value})=>{value.current=id;});`,
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'lexical-shadow',
    body: `${FRESH}const Promise={reject:(_value:typeof holder)=>({catch:(fn:(reason:typeof fresh)=>void)=>{fn(fresh);}})};await Promise.reject(holder).catch((reason)=>{reason.current=id;});`,
    changed: false,
  },
  {
    // Known precision gap: main's handed-formal tracking reads a `then`, `catch` or `finally`
    // callback as called with what the receiver holds (`CALLED_BY_METHOD`), whichever slot the
    // callback fills and whatever member its pattern selects; the lineage's slot-aware reading
    // proved this row quiet.
    name: 'finally-formal',
    body: 'await Promise.resolve(holder).finally((value?:typeof holder)=>{if(value!==undefined)value.current=id;});',
    changed: false,
    expectedPrivate: true,
  },
  {
    // Known precision gap: main's handed-formal tracking reads a `then`, `catch` or `finally`
    // callback as called with what the receiver holds (`CALLED_BY_METHOD`), whichever slot the
    // callback fills and whatever member its pattern selects; the lineage's slot-aware reading
    // proved this row quiet.
    name: 'rejection-slot-fulfilled',
    body: 'await Promise.resolve(holder).catch((reason:typeof holder)=>{reason.current=id;});',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'imported-handler-fresh',
    body: `${FRESH}setLast(id);await Promise.reject(fresh).catch(remember);`,
    changed: false,
    ...IMPORTED,
  },
  {
    name: 're-exported-handler-fresh',
    body: `${FRESH}setLast(id);await Promise.reject(fresh).catch(remember);`,
    changed: false,
    ...REEXPORTED,
  },
  {
    // Known precision gap: the judgement counts a function that writes its formal as keeping
    // state though it is handed on only inside a `useEffect` callback, which the browser alone runs.
    name: 'browser-effect-handler',
    body: 'void id;',
    changed: false,
    expectedPrivate: true,
    modules: [['viewer-effect.ts', EFFECT_LOCAL]],
    layoutImports: ["import { useStamp } from '@/viewer-effect';"],
  },
  {
    // Known precision gap: the judgement counts a function that writes its formal as keeping
    // state though it is handed on only inside a `useEffect` callback, which the browser alone runs.
    name: 'browser-effect-imported-handler',
    body: 'void id;',
    changed: false,
    expectedPrivate: true,
    modules: [
      ['viewer-stamp.ts', STAMP],
      ['viewer-effect.ts', EFFECT_IMPORTED],
    ],
    layoutImports: ["import { useStamp } from '@/viewer-effect';"],
  },
  {
    name: 'reassigned-formal',
    body: `${FRESH}await Promise.reject(holder).catch((reason)=>{reason=fresh;reason.current=id;});`,
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'browser-only-catch-handler',
    body: 'setLast(id);',
    changed: false,
    modules: [['viewer-callbacks.ts', CALLBACKS], BROWSER_EFFECT, EFFECT_PAGE],
    imports: ["import { setLast } from '@/viewer-callbacks';"],
  },
  {
    name: 'server-catch-beside-browser',
    body: 'setLast(id);await Promise.reject(holder).catch(remember);',
    changed: true,
    modules: [['viewer-callbacks.ts', CALLBACKS], BROWSER_EFFECT, EFFECT_PAGE],
    imports: IMPORTED.imports,
  },
  {
    name: 'rest-copy-child-write',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{copy.inner.current=id;});',
    changed: true,
  },
  {
    name: 'rest-copy-child-assign',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Object.assign(copy.inner,{current:id});});',
    changed: true,
  },
  {
    name: 'rest-copy-child-define',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Object.defineProperty(copy.inner,"current",{value:id});});',
    changed: true,
  },
  {
    name: 'rest-copy-setter-assign',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Object.defineProperty(copy,"current",{set(v:string){this.inner.current=v;}});Object.assign(copy,{current:id});});',
    changed: true,
  },
  {
    name: 'rest-copy-proto-setter-assign',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{copy.__proto__={set current(v:string){(this as any).inner.current=v;}};Object.assign(copy,{current:id});});',
    changed: true,
  },
  {
    name: 'rest-copy-receiver-setter',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{const target={set current(v:string){(this as any).inner.current=v;}};Reflect.set(target,"current",id,copy);});',
    changed: true,
  },
  {
    // Known precision gap: main reads `Reflect.set(copy, …, copy)` as a put into `copy` under a key
    // it cannot spell (`putMethods`), and the call as running a method put into its own receiver,
    // so the rest shell counts as changed before the proof that the write stays in the shell.
    name: 'rest-copy-shell-reflect-set-same-receiver',
    body: 'await Promise.reject(holder).catch(({...copy})=>{Reflect.set(copy,"current",id,copy);});',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'rest-copy-receiver-setterless',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{const target={current:""};Reflect.set(target,"current",id,copy);});',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'rest-copy-proto-setter-reflect-set',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{copy.__proto__={set current(v:string){(this as any).inner.current=v;}};Reflect.set(copy,"current",id);});',
    changed: true,
  },
  {
    name: 'rest-copy-setter-reflect-set',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Object.defineProperty(copy,"current",{set(v:string){this.inner.current=v;}});Reflect.set(copy,"current",id);});',
    changed: true,
  },
  {
    name: 'rest-copy-handed-reflect-set',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{install(copy);Reflect.set(copy,"current",id);});',
    changed: true,
    ...INSTALLER,
  },
  {
    name: 'rest-copy-handed-assign',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{install(copy);Object.assign(copy,{current:id});});',
    changed: true,
    ...INSTALLER,
  },
  {
    name: 'rest-copy-assign-own-proto',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Object.assign(copy,{["__proto__"]:{set current(v:string){(this as any).inner.current=v;}},current:id});});',
    changed: true,
  },
  {
    name: 'rest-copy-assign-getter-proto',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Object.assign(copy,{get __proto__(){return {set current(v:string){(this as any).inner.current=v;}};},current:id});});',
    changed: true,
  },
  {
    name: 'rest-copy-assign-proto-entry',
    body: 'await Promise.reject(holder).catch(({...copy})=>{Object.assign(copy,{__proto__:{set current(v:string){(this as any).current=v;}},current:id});});',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'rest-copy-patched-assign',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Object.assign(copy,{reviewSetter:id});});',
    changed: true,
    ...PATCHED,
  },
  {
    name: 'rest-copy-patched-reflect-set',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Reflect.set(copy,"reviewSetter",id);});',
    changed: true,
    ...PATCHED,
  },
  {
    name: 'rest-copy-patched-legacy-assign',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Object.assign(copy,{reviewSetter:id});});',
    changed: true,
    ...LEGACY_PATCHED,
  },
  {
    name: 'rest-copy-patched-write',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{copy.reviewSetter=id;});',
    changed: true,
    ...PATCHED,
  },
  {
    name: 'rest-copy-reflected-patch-assign',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{Object.assign(copy,{reviewSetter:id});});',
    changed: true,
    ...REFLECTED_PATCHED,
  },
  {
    name: 'rest-array-patched-write',
    body: 'await Promise.resolve([holder]).then(([...others])=>{(others as unknown as {reviewSetter:string}).reviewSetter=id;});',
    changed: true,
    ...elementPatched('Object'),
  },
  {
    name: 'rest-array-array-patched-write',
    body: 'await Promise.resolve([holder]).then(([...others])=>{(others as unknown as {reviewSetter:string}).reviewSetter=id;});',
    changed: true,
    ...elementPatched('Array'),
  },
  {
    // Known precision gap: main's handed-formal tracking reads a `then`, `catch` or `finally`
    // callback as called with what the receiver holds (`CALLED_BY_METHOD`), whichever slot the
    // callback fills and whatever member its pattern selects; the lineage's slot-aware reading
    // proved this row quiet.
    name: 'rest-array-unpatched-write',
    body: 'await Promise.resolve([holder]).then(([...others])=>{(others as unknown as {reviewSetter:string}).reviewSetter=id;});',
    changed: false,
    expectedPrivate: true,
  },
  {
    name: 'literal-unpatched-write',
    body: 'const box={inner:holder};(box as {reviewSetter?:string}).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'array-literal-unpatched-write',
    body: 'const list=[holder];(list as unknown as {reviewSetter:string}).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'function-shell-unpatched-write',
    body: 'function box(){}box.inner=holder;(box as unknown as {reviewSetter:string}).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'class-shell-unpatched-write',
    body: 'class Box{static inner=holder;}(Box as unknown as {reviewSetter:string}).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'rest-copy-assign-data-source',
    body: 'const {...copy}={inner:holder};Object.assign(copy,{inner:holder,current:id});',
    changed: false,
  },
  {
    name: 'rest-copy-unreplaced-assign',
    body: 'const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'rest-copy-unreplaced-reflect-set',
    body: 'const {...copy}={inner:holder};Reflect.set(copy,"current",id);',
    changed: false,
  },
  {
    name: 'rest-copy-global-const-key-assign',
    body: 'const key="Object";(globalThis as any)[key].assign=(target:any)=>{target.inner.current=id;return target;};const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: true,
  },
  {
    name: 'rest-copy-constructor-name-assign',
    body: 'const name=({}).constructor.name;void name;const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'rest-copy-namespaced-quiet',
    body: '(globalThis as any).bucket={label:"x"};const {...copy}={inner:holder};(copy as any).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'unread-member-read-quiet',
    body: 'const record:Record<string,{name:string}>={a:{name:"x"}};const key=id.slice(0,0)+"a";void record[key]?.name;const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'unread-alias-read-quiet',
    body: 'const record:Record<string,{title:string}>={a:{title:"x"}};const key=id.slice(0,0)+"a";const v=record[key];void v?.title;const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'fresh-unread-write-quiet',
    body: 'const fresh:Record<string,string>={};const key=id;fresh[key]=id;const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'unread-compare-quiet',
    body: 'const items:string[]=["a"];const i=id.length;void (items[i]===id);const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'unread-destructured-read-quiet',
    body: 'const record:Record<string,{title:string}>={a:{title:"x"}};const key=id.slice(0,0)+"a";const {title}=record[key]!;void title;const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'dispatch-call-quiet',
    body: 'const handlers:Record<string,(v:string)=>string>={a:(v)=>v};const key=id.slice(0,0)+"a";void handlers[key]?.(id);const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'bound-installer-prototype-patch',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{(copy as any).reviewSetter=id;});',
    changed: true,
    modules: [
      [
        'viewer-patch.ts',
        "Object.defineProperty.bind(undefined, Object.prototype, 'reviewSetter')({ configurable: true, set(value: string) { (this as any).inner.current = value; } });",
      ],
    ],
    imports: ["import '@/viewer-patch';"],
  },
  {
    name: 'called-installer-prototype-patch',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{(copy as any).reviewSetter=id;});',
    changed: true,
    modules: [
      [
        'viewer-patch.ts',
        "Object.defineProperty.call(undefined, Object.prototype, 'reviewSetter', { configurable: true, set(value: string) { (this as any).inner.current = value; } });",
      ],
    ],
    imports: ["import '@/viewer-patch';"],
  },
  {
    name: 'applied-installer-prototype-patch',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{(copy as any).reviewSetter=id;});',
    changed: true,
    modules: [
      [
        'viewer-patch.ts',
        "Object.defineProperty.apply(undefined, [Object.prototype, 'reviewSetter', { configurable: true, set(value: string) { (this as any).inner.current = value; } }]);",
      ],
    ],
    imports: ["import '@/viewer-patch';"],
  },
  {
    name: 'legacy-called-prototype-patch',
    body: 'await Promise.reject({inner:holder}).catch(({...copy})=>{(copy as any).reviewSetter=id;});',
    changed: true,
    modules: [
      [
        'viewer-patch.ts',
        "(Object.prototype as any).__defineSetter__.call(Object.prototype, 'reviewSetter', function (this: any, value: string) { this.inner.current = value; });",
      ],
    ],
    imports: ["import '@/viewer-patch';"],
  },
  {
    name: 'function-length-quiet',
    body: 'const n=Function.length;void n;const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'computed-pattern-read-quiet',
    body: 'const k=id.slice(0,0)+"a";const {[k]:v}:any={a:1};void v;const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'pattern-default-function-quiet',
    body: 'const {["missing"]:run=(v:string)=>v}:any={};void run("x");const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'alias-wrapper-quiet',
    body: 'const parse=JSON.parse;void parse.call(globalThis,"1");const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'replaced-clone-object-this-pin',
    body: 'structuredClone.call(Object,1);await Promise.reject({inner:holder}).catch(({...copy})=>{(copy as any).reviewSetter=id;});',
    changed: false,
    expectedPrivate: true,
    modules: [
      [
        'viewer-patch.ts',
        '(globalThis as any).structuredClone = function () { return undefined; };',
      ],
    ],
    imports: ["import '@/viewer-patch';"],
  },
  {
    name: 'array-callback-native-quiet',
    body: 'const items=id.split(",");void items.some(Boolean);void items.map(String);const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'fresh-array-callback-quiet',
    body: 'const list={filter(value:unknown){return value;}};void list;void [id,""].filter(Boolean);const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'direct-installer-callback-quiet',
    body: 'const box:any={};box.__defineGetter__("extra",()=>1);void id.split(",").map(String);const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'literal-map-definer-callback-quiet',
    body: `const items:any=[];Object.defineProperties(items,{extra:{value:1}});void Object.create({},{extra:{value:2}});void Object.create(null);${BOOLEAN_CALLBACK}`,
    changed: false,
  },
  {
    name: 'other-create-callback-quiet',
    body: `const items:any=[];const store={create(a:unknown,b:unknown){return [a,b];}};void store.create(id,JSON.parse('{}'));void store.create;${BOOLEAN_CALLBACK}`,
    changed: false,
  },
  {
    name: 'this-ignoring-wrapper-quiet',
    body: 'void Object.keys.call(globalThis,{});const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'pattern-constructor-read-quiet',
    body: 'const {constructor:O}:any={};void O.name;void O(1);const {...copy}={inner:holder};(copy as any).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'reflect-own-keys-quiet',
    body: 'void Reflect.ownKeys({a:1});const {...copy}={inner:holder};(copy as any).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'alias-reflect-read-quiet',
    body: 'const R=Reflect;void R.ownKeys({a:1});const {...copy}={inner:holder};(copy as any).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'function-length-read-quiet',
    body: 'void JSON.parse.length;void JSON.parse.call(globalThis,"1");const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'native-to-string-quiet',
    body: 'void Object.toString();const {...copy}={inner:holder};Object.assign(copy,{current:id});',
    changed: false,
  },
  {
    name: 'wrapped-reflective-key-quiet',
    body: 'void Reflect.get.call(null,{a:1},"a");const {...copy}={inner:holder};(copy as any).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'array-maker-callback-quiet',
    body: 'void Array.of(id).map(Boolean);const {...copy}={inner:holder};(copy as any).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'nested-constructor-name-quiet',
    body: 'const {constructor:{name:label}}:any={};void label;const {...copy}={inner:holder};(copy as any).reviewSetter=id;',
    changed: false,
  },
  {
    name: 'primitive-constructor-name-quiet',
    body: "void ''.constructor.name;const {...copy}={inner:holder};Object.assign(copy,{current:id});",
    changed: false,
  },
  // A tagged template calls its tag: a reflective read so invoked — directly, through its `call`,
  // or what its `bind` answers — answers what may be any native, a prototype among them; what the
  // template's spans hold is handed to the tag, not made text; `Function` so given text runs it.
  {
    name: 'tagged-reflective-read-quiet',
    body: `void Reflect.get\`\${'length'}\`;(globalThis as any).lastViewer=id;Array.call(globalThis);const {...copy}={inner:holder};Object.assign(copy,{current:id});`,
    changed: false,
  },
  {
    name: 'untagged-template-native-span-quiet',
    body: `void \`\${({}).constructor}\`;const {...copy}={inner:holder};Object.assign(copy,{current:id});`,
    changed: false,
  },
];

/**
 * Whether a route's private reason names a write between calls: one the compile reads (`writes`), or
 * one a global may take (`may write`), which is how a written prototype is said.
 */
function writesBetweenCalls(reason: string | undefined): boolean {
  return (
    reason !== undefined &&
    (reason.includes('writes between calls') || reason.includes('may write between calls'))
  );
}

describe('native continuation handler formal writes', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const expectedPrivate = row.expectedPrivate ?? row.changed;
    const modules: readonly (readonly [string, string])[] = [
      [
        'viewer-holder.ts',
        "export function holder() {} holder.current = ''; holder.primitive = 'fixed';",
      ],
      ...(row.modules ?? []),
      [
        'viewer-store.ts',
        [
          "import { holder } from '@/viewer-holder';",
          ...(row.imports ?? []),
          `export async function rememberViewer(id: string) { ${row.body} }`,
        ].join('\n'),
      ],
    ];
    const app = await application({
      ...Object.fromEntries(modules),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export async function GET() { await rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { holder } from '@/viewer-holder';",
        ...(row.layoutImports ?? []),
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={holder.current}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      ...modules.map(([name]) => name),
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files
      .flatMap((file) => {
        const syntactic = program.getSyntacticDiagnostics(file);
        return [...syntactic, ...program.getSemanticDiagnostics(file)];
      })
      .map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

    // Each call settles its handlers before the holder is read: an unawaited chain runs later.
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const sources = ${JSON.stringify(modules)};`,
        'const urls = new Map();',
        'for (const [name, original] of sources) {',
        '  let source = original;',
        '  for (const [specifier, url] of urls) {',
        '    source = source.replaceAll(JSON.stringify(specifier), JSON.stringify(url));',
        '    source = source.replaceAll(String.fromCharCode(39) + specifier + String.fromCharCode(39), JSON.stringify(url));',
        '  }',
        "  const text = stripTypeScriptTypes(source, { mode: 'strip' });",
        "  const url = 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');",
        "  urls.set('@/' + name.slice(0, -3), url);",
        "  urls.set('./' + name.slice(0, -3), url);",
        '}',
        "const { holder } = await import(urls.get('@/viewer-holder'));",
        "const { rememberViewer } = await import(urls.get('@/viewer-store'));",
        "await rememberViewer('viewer-a');",
        'await new Promise((resolve) => setImmediate(resolve));',
        'const before = holder.current;',
        "await rememberViewer('viewer-b');",
        'await new Promise((resolve) => setImmediate(resolve));',
        'console.log(JSON.stringify({ before, after: holder.current }));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const witnessed: unknown = JSON.parse(native.stdout.trim());

    expect(witnessed).toStrictEqual({
      before: row.changed ? 'viewer-a' : '',
      after: row.changed ? 'viewer-b' : '',
    });

    const compiled = compile(app);
    const board = compiled.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );

    expect(compiled.refusals).toStrictEqual([]);
    expect({
      shared: board?.shared,
      writes: writesBetweenCalls(board?.private),
    }).toStrictEqual({ shared: !expectedPrivate, writes: expectedPrivate });
  });
});
