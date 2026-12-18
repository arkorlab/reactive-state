import type { Plugin } from 'vite';

import { inert } from '../no-authority/inert.ts';

/**
 * The hooks of other plugins Vite's plugin watches of a build that selects props: each plugin's `load` and `transform` wrapped once, its `filter`, `order`
 * and `this` kept, and each plugin an environment answers in its place (`applyToEnvironment`); a
 * wrapper tells each build that watches it now of each file the compile read that the hook
 * changes, and hands back the hook's answer as it was. Of a process that builds again, of the same
 * inline plugins, a hook is wrapped once, and a build that is over is told of nothing more.
 */

/** The package's own plugin's name, which watches no hook of its own. */
const OWN = 'reactive-state';

/** What a hook of Vite's plugins is called with as `this`, as the plugin reads it. */
export interface HookContext {
  readonly environment?:
    | {
        readonly name: string;
        readonly config: {
          readonly build: { readonly write: boolean };
          readonly consumer?: 'client' | 'server' | undefined;
        };
        /** The plugins of the environment, which Vite hands Rolldown as they are once it builds. */
        readonly plugins?: readonly Plugin[] | undefined;
      }
    | undefined;
}

/**
 * The code a hook answered, if it answered any: of a code other than a string, such as Rolldown's
 * `RolldownMagicString`, its text.
 */
function codeOf(result: unknown): string | undefined {
  if (typeof result === 'string') return result;
  const code = (result as { readonly code?: unknown } | null | undefined)?.code;
  if (code === undefined || code === null) return undefined;
  return typeof code === 'string' ? code : (code as { toString(): string }).toString();
}

/** A hook's function, as the selection keeps it. */
export type HookFunction = (...args: never[]) => unknown;

/** A hook's function: itself, or the `handler` of a hook of an object. */
function handlerOf(hook: unknown): HookFunction | undefined {
  const found: unknown =
    typeof hook === 'function' ? hook : (hook as { readonly handler?: unknown } | null)?.handler;
  return typeof found === 'function' ? (found as HookFunction) : undefined;
}

/** Whether `value` is a promise, or another thenable a hook answers. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as { readonly then?: unknown } | null)?.then === 'function';
}

/** `answer`, a hook's, handed to `after` once it is there: at once, of an answer of no promise. */
function afterAnswer(answer: unknown, after: (result: unknown) => unknown): unknown {
  if (!isThenable(answer)) return after(answer);
  return (async () => after(await answer))();
}

/** What a wrapped hook tells of the modules it changes. */
export interface Watcher {
  /** Whether the module `id` is one the selection watches: a file the compile read. */
  readonly concerns: (id: string) => boolean;
  /**
   * Told of each such module a plugin of the name `name` changes, of the hook's context: none, of
   * a hook another plugin called as a function of its own.
   */
  readonly changed: (context: HookContext | undefined, id: string, name: string) => void;
  /**
   * Told of the code a plugin of the name `name` loads each such module as, which changes it where
   * it is other than what the compile read of it.
   */
  readonly loaded: (
    context: HookContext | undefined,
    id: string,
    code: string,
    name: string,
  ) => void;
  /** Told of what refuses the selection whatever the build does: a plugin's `options` that changes it. */
  readonly refused: (refusal: string) => void;
  /** Each hook's function the selection wrapped, which a plugin hands Rolldown once it builds. */
  readonly wrappers: WeakSet<HookFunction>;
  /** Whether its build is over: a hook it wrapped tells it of nothing more. */
  closed: boolean;
}

/**
 * The watchers each wrapper of a hook tells, of each build that watches it: one wrapper of a hook
 * of any number of builds, as a process that builds again hands each the same inline plugins.
 */
const watchersOf = new WeakMap<HookFunction, Set<Watcher>>();

/** `watchers` but those whose build is over, which it lets go of. */
function open(watchers: Set<Watcher>): Watcher[] {
  for (const watcher of watchers) {
    if (watcher.closed) watchers.delete(watcher);
  }
  return [...watchers];
}

/**
 * Wraps `plugin`'s `kind` of hook so that each module `watcher` concerns that it changes is told,
 * of the context it was called with: of `load`, the code it answers, which the watcher checks
 * against what the compile read; of `transform`, code other than it was handed. Of each other
 * module, the hook's answer is handed back as it was.
 */
function watch(plugin: Plugin, kind: 'load' | 'transform', watcher: Watcher): void {
  /** A plugin's hook, as a function. */
  type Handler = (this: HookContext | undefined, ...args: unknown[]) => unknown;
  const hook = plugin[kind] as Handler | { handler: unknown } | undefined;
  if (hook === undefined) return;
  const found: unknown = typeof hook === 'function' ? hook : hook.handler;
  if (typeof found !== 'function') return;
  const original = found as Handler;
  // A hook another build wrapped already tells this one too.
  const told = watchersOf.get(original);
  if (told !== undefined) {
    open(told);
    told.add(watcher);
    watcher.wrappers.add(original);
    return;
  }
  const watchers = new Set([watcher]);
  function wrapped(this: HookContext | undefined, ...args: unknown[]): unknown {
    const id = kind === 'transform' ? args[1] : args[0];
    const answer = original.apply(this, args);
    if (typeof id !== 'string') return answer;
    const concerned = open(watchers).filter((each) => each.concerns(id));
    if (concerned.length === 0) return answer;
    return afterAnswer(answer, (result) => {
      const code = codeOf(result);
      if (code === undefined) return result;
      for (const each of concerned) {
        if (kind === 'load') each.loaded(this, id, code, plugin.name);
        else if (code !== args[0]) each.changed(this, id, plugin.name);
      }
      return result;
    });
  }
  watchersOf.set(wrapped, watchers);
  watcher.wrappers.add(wrapped);
  if (typeof hook === 'function') Object.assign(plugin, { [kind]: wrapped });
  else Object.assign(hook, { handler: wrapped });
}

/** What of Rolldown's input options a plugin's `options` may change, as the selection reads them. */
interface InputOptions {
  readonly plugins?: unknown;
  readonly transform?: unknown;
}

/** Each plugin of `plugins`, Rolldown's input option, of each list inside it. */
function pluginsOf(plugins: unknown): unknown[] {
  return Array.isArray(plugins) ? plugins.flat(Infinity) : [plugins];
}

/** The defines of `transform`, Rolldown's transform of each module, as one names them. */
function definesOf(transform: unknown): Readonly<Record<string, unknown>> {
  const { define } = (transform ?? {}) as { readonly define?: unknown };
  return define !== null && typeof define === 'object' ? (define as Record<string, unknown>) : {};
}

/** `transform`, Rolldown's transform of each module, but its defines, which are checked apart. */
function withoutDefine(transform: unknown): unknown {
  if (transform === null || typeof transform !== 'object') return transform;
  return Object.fromEntries(Object.entries(transform).filter(([key]) => key !== 'define'));
}

/** `value` as a text that tells it from another, or itself where no text can be made of it. */
function snapshotOf(value: unknown): unknown {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return value;
  }
}

/**
 * Wraps `plugin`'s `options`, once of any number of builds, so that an answer, or a change of what
 * it was handed, that puts other plugins in what Rolldown runs, changes its transform of each
 * module but its defines (an injection, a plugin of Oxc's), or defines what reads a module, refuses
 * each build that watches it: Rolldown runs no plugin and no transform the selection did not see.
 * Vite's own (`vite:define`) adds the configuration's defines, each checked so (`inert`).
 */
function watchOptions(plugin: Plugin, watcher: Watcher): void {
  const original = handlerOf(plugin.options) as
    | ((this: unknown, options: InputOptions) => unknown)
    | undefined;
  if (original === undefined) return;
  const told = watchersOf.get(original);
  if (told !== undefined) {
    open(told);
    told.add(watcher);
    watcher.wrappers.add(original);
    return;
  }
  const watchers = new Set([watcher]);
  function options(this: unknown, given: InputOptions): unknown {
    const plugins = pluginsOf(given.plugins);
    const rest = snapshotOf(withoutDefine(given.transform));
    const defined = { ...definesOf(given.transform) };
    return afterAnswer(original?.call(this, given), (result) => {
      const after = (result ?? given) as InputOptions;
      const others = pluginsOf(after.plugins);
      const swapped =
        others.length !== plugins.length || others.some((each, index) => each !== plugins[index]);
      const reading = Object.entries(definesOf(after.transform)).find(
        ([key, value]) => defined[key] !== value && !inert(value),
      );
      let refusal: string | undefined;
      if (swapped)
        refusal = `the \`options\` of \`${plugin.name}\` changed the plugins Rolldown runs`;
      else if (snapshotOf(withoutDefine(after.transform)) !== rest) {
        refusal = `the \`options\` of \`${plugin.name}\` changed Rolldown's transform`;
      } else if (reading !== undefined) {
        refusal = `the \`options\` of \`${plugin.name}\` defines \`${reading[0]}\`, which reads what a module holds`;
      }
      if (refusal !== undefined) for (const each of open(watchers)) each.refused(refusal);
      return result;
    });
  }
  watchersOf.set(options, watchers);
  watcher.wrappers.add(options);
  const hook: unknown = plugin.options;
  if (typeof hook === 'function') Object.assign(plugin, { options });
  else Object.assign(hook as { handler: unknown }, { handler: options });
}

/** What adopts the plugins an environment answers, of each build that watches it. */
interface Adopter {
  readonly watcher: Watcher;
  readonly adopt: (value: unknown) => unknown;
}

/** The adopters each wrapper of an `applyToEnvironment` hands its answer, as of a hook's watchers. */
const adoptersOf = new WeakMap<HookFunction, Set<Adopter>>();

/**
 * What of a build goes unwatched, if anything does: a plugin of `plugins`, an environment's, whose
 * `load` or `transform` is no function of `wrappers`, as a plugin set it once the selection wrapped
 * it; or a plugin of `bundled`, what Rolldown was handed, that is none of `plugins`.
 */
export function unwatched(
  plugins: readonly Plugin[],
  bundled: readonly unknown[],
  wrappers: WeakSet<HookFunction>,
): string | undefined {
  const left = new Map<unknown, number>();
  for (const plugin of plugins) {
    left.set(plugin.name, (left.get(plugin.name) ?? 0) + 1);
    if (plugin.name === OWN) continue;
    for (const kind of ['load', 'options', 'transform'] as const) {
      const handler = handlerOf(plugin[kind]);
      if (handler !== undefined && !wrappers.has(handler)) {
        return `the \`${kind}\` of \`${plugin.name}\` went unwatched`;
      }
    }
  }
  for (const each of bundled) {
    const { name } = (each ?? {}) as { readonly name?: unknown };
    const count = left.get(name) ?? 0;
    if (count === 0) return `\`${String(name)}\` joined the build unwatched`;
    left.set(name, count - 1);
  }
  return undefined;
}

/**
 * Wraps each plugin of `plugins`, but the package's own, and each a plugin answers in its place of
 * an environment (`applyToEnvironment`) — inside a list or a promise of it too, as Vite flattens
 * what it is answered — once each, of the plugins `watched` holds.
 */
export function watchAll(
  plugins: readonly Plugin[],
  watcher: Watcher,
  watched: WeakSet<Plugin>,
): void {
  const adopt = (value: unknown): unknown => {
    if (isThenable(value)) return (async () => adopt(await value))();
    if (Array.isArray(value)) return value.map((item) => adopt(item));
    if (value !== null && typeof value === 'object' && 'name' in value) wrapped(value as Plugin);
    return value;
  };
  const adopter: Adopter = { adopt, watcher };
  function wrapped(plugin: Plugin): void {
    if (watched.has(plugin) || plugin.name === OWN) return;
    watched.add(plugin);
    watch(plugin, 'load', watcher);
    watch(plugin, 'transform', watcher);
    watchOptions(plugin, watcher);
    const apply = plugin.applyToEnvironment;
    if (typeof apply !== 'function') return;
    // An answer another build wraps already is handed this one's too.
    const adopting = adoptersOf.get(apply);
    if (adopting !== undefined) {
      adopting.add(adopter);
      return;
    }
    const adopters = new Set([adopter]);
    /** A plugin's `applyToEnvironment`, which answers the plugins of an environment in its place. */
    type Answering = NonNullable<Plugin['applyToEnvironment']>;
    const answers: Answering = apply;
    function applyToEnvironment(
      this: unknown,
      ...args: Parameters<Answering>
    ): ReturnType<Answering> {
      let answer: unknown = answers.apply(this, args);
      for (const each of adopters) {
        if (each.watcher.closed) adopters.delete(each);
        else answer = each.adopt(answer);
      }
      return answer as ReturnType<Answering>;
    }
    adoptersOf.set(applyToEnvironment, adopters);
    plugin.applyToEnvironment = applyToEnvironment;
  }
  for (const plugin of plugins) wrapped(plugin);
}
