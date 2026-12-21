import path from 'node:path';

import {
  type Aliases,
  aliasesOf,
  isFile,
  mayAlias,
  NO_ALIASES,
  ordinaryHookLookup,
  ordinaryPropertyJsx,
  type RecordExtended,
  singleHookAlias,
  usesReactJsx,
} from '../authority/aliases.ts';
import { hookConfigResolution, type ModuleResolution } from './module-resolutions.ts';
import { NO_AUTHORITY_CLIENT } from './no-authority-runtime.ts';
import type { ManifestStore } from './packages.ts';

/** One compile's configuration choices, used by module lookup, JSX planning and its build digest. */
export class Configurations {
  readonly #aliases = new Map<string, Aliases>();
  readonly #jsxConfigReads = new Map<string, string>();
  readonly #resolutions: Map<string, ModuleResolution>;
  readonly #ordinaryHookConfigs = new Map<string, boolean>();
  readonly #packageSubpathConfigs = new Set<string>();
  readonly #recordExtended: RecordExtended = (importer, specifier, file) => {
    const resolution: ModuleResolution = {
      kind: 'extends',
      importer,
      specifier,
      file: file ?? null,
    };
    this.#resolutions.set(JSON.stringify(resolution), resolution);
    if (
      !specifier.startsWith('.') &&
      !path.isAbsolute(specifier) &&
      specifier.split('/').length > (specifier.startsWith('@') ? 2 : 1)
    )
      this.#packageSubpathConfigs.add(importer);
  };

  constructor(resolutions: Map<string, ModuleResolution>) {
    this.#resolutions = resolutions;
  }

  aliases(tsconfig: string | undefined): Aliases {
    if (tsconfig === undefined) {
      return NO_ALIASES;
    }
    let aliases = this.#aliases.get(tsconfig);
    if (aliases === undefined) {
      aliases = aliasesOf(tsconfig, this.#recordExtended);
      this.#aliases.set(tsconfig, aliases);
    }
    return aliases;
  }

  allowsPackageReact(config: string): boolean {
    const aliases = this.aliases(isFile(config) ? config : undefined);
    // Node caches package subpath exports across builds. Only this project's config chain matters.
    return !(
      mayAlias(aliases, 'react') ||
      aliases.files.some(({ file }) => this.#packageSubpathConfigs.has(file))
    );
  }

  projectedConfig(file: string, manifests: ManifestStore, properties: boolean): string | undefined {
    const choice = hookConfigResolution(file, manifests);
    this.#resolutions.set(JSON.stringify(choice), choice);
    if (choice.file === null) return undefined;
    const config = choice.file;
    let ordinary = this.#ordinaryHookConfigs.get(config);
    if (ordinary === undefined) {
      const aliases = this.aliases(config);
      ordinary =
        !mayAlias(aliases, '@arkorlab/reactive-state/react') &&
        !mayAlias(aliases, NO_AUTHORITY_CLIENT) &&
        aliases.files.every((entry) => !this.#packageSubpathConfigs.has(entry.file)) &&
        ordinaryHookLookup(aliases);
      this.#ordinaryHookConfigs.set(config, ordinary);
    }
    return ordinary && (!properties || ordinaryPropertyJsx(this.aliases(config)))
      ? config
      : undefined;
  }

  allowsHookHelper(config: string, specifier: string, file: string): boolean {
    return singleHookAlias(this.aliases(config), specifier, file);
  }

  usesReactJsx(config: string): boolean {
    return !isFile(config) || usesReactJsx(config, this.#jsxConfigReads, this.#recordExtended);
  }

  reads(): ReadonlyMap<string, string> {
    const reads = new Map(this.#jsxConfigReads);
    for (const { files } of this.#aliases.values()) {
      for (const { file, text } of files) reads.set(file, text);
    }
    return reads;
  }
}
