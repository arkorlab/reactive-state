import type { CompiledComponent } from './emit-app.ts';
import { withoutView } from './emit-view.ts';
import type { Modules } from './modules.ts';
import { type HookProjections, hookProjections } from './projected-hooks.ts';
import { viewFiles } from './view-files.ts';

/**
 * How each build — of the authority, and of none — writes its components' clients: whether a file
 * of the application's stands at each component's view's path (`<id>.view`) in the output
 * directory, where no view is written (`BuildFacts.writesView`) — today's plan then draws the whole
 * client (`withoutView`); the copies of the custom hooks projected for the keys their callers read;
 * and whether a client imports React's own package.
 */

export interface ClientPlan {
  /** Each component, its plans of today as its client is written of them. */
  readonly components: readonly CompiledComponent[];
  /**
   * Whether the application holds each view's file, by its stem, of each component of a return:
   * what the outputs are kept with.
   */
  readonly views: Readonly<Record<string, boolean>>;
  readonly projections: HookProjections;
}

/**
 * The plan of the clients of `components`, of the compile's `options` — the object it was given,
 * which may say whether the build's browser imports are its bundler's own — and its directories.
 */
export function clientPlan(
  components: readonly CompiledComponent[],
  modules: Modules,
  {
    config,
    options,
    outDir,
    srcDir,
  }: {
    readonly config: string;
    readonly options: { readonly appDir?: string | undefined };
    readonly outDir: string;
    readonly srcDir: string;
  },
): ClientPlan {
  const candidates = components.flatMap(({ component }) =>
    component.render === undefined ? [] : [`${component.id}.view`],
  );
  const views = viewFiles(outDir, candidates);
  const planned = components.map((compiled) =>
    views[`${compiled.component.id}.view`] === true ? withoutView(compiled) : compiled,
  );
  const projections = hookProjections(planned, modules, {
    config,
    outDir,
    project: options,
    srcDir,
  });
  return { components: planned, projections, views };
}

/**
 * Whether the client written of a file imports React's own package, of the JSX the build compiles
 * (`reactJsx`) and its configuration (`usesPackageReact`): and, asked of a projected hook's file,
 * whether that file reaches the same framework and React as the client does.
 */
export function packageReactOf(
  modules: Modules,
  config: string,
  reactJsx: boolean,
): (file: string, projectedHook?: string) => boolean {
  return (file, projectedHook) => reactJsx && modules.usesPackageReact(config, file, projectedHook);
}
