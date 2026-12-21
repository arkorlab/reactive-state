import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { PropertyResolution } from './property-import.ts';
import { byResolution, type RootPropertyConsumers } from './root-property-consumers.ts';

/**
 * What a build that runs no authority writes beside its outputs of what its roots' Client Components
 * read (`root-property-consumers.ts`), for the framework's build to check before it says so to the
 * roots (`__REACTIVE_STATE_PROPERTY_BUILD__`): the build's id, which each root that reads less than
 * whole props names; the files the compile read and the requests it resolved, each of which the
 * bundle must resolve as the compile did; and each of those imports by the module that makes it and
 * the file it resolved to, for a plugin that asks the bundler itself (`resolutions`). Written last,
 * once each root it describes is in place, and taken away with the build's other leftovers where a
 * build reads no less than whole props — a file of its name that does not open as it does is
 * another's, which a build takes nothing away of.
 */

/** The record's file, in the outputs' directory. */
export const PROPERTY_BUILD_FILE = 'property-build.json';

/** The record's form, which a reader of another form passes over: 2 names its `resolutions`. */
const VERSION = 2;

/** Who wrote the record, its first field, which tells it from another's file of its name. */
const WRITER = '@arkorlab/reactive-state';

/** How a record opens, as `propertyBuildText` writes it. */
const OPENING = `{\n  "generatedBy": ${JSON.stringify(WRITER)},`;

/** Whether `text` is a record a compile wrote. */
export function isPropertyBuildText(text: string | undefined): boolean {
  return text?.startsWith(OPENING) === true;
}

export interface PropertyBuildRecord {
  readonly generatedBy: typeof WRITER;
  readonly version: typeof VERSION;
  /** The build whose roots read less than whole props. */
  readonly buildId: string;
  /** The application's root, from the outputs' directory: what `files` are named from. */
  readonly root: string;
  /** The configuration the compile resolved the requests by, from the outputs' directory. */
  readonly config: string;
  readonly propertyImports: {
    readonly files: readonly string[];
    readonly requests: readonly string[];
    /** Each import of `requests`, by the module that makes it and the file it resolved to. */
    readonly resolutions: readonly PropertyResolution[];
  };
}

/**
 * The record of `consumers`, of the build `buildId` written into `outDir`, as its file holds it, of
 * each component whose own client reads less than whole props (`clients`, by its id), and whether
 * its root contains a view. The root imports the client in either case.
 */
export function propertyBuildText(
  consumers: RootPropertyConsumers,
  build: {
    readonly buildId: string;
    readonly config: string;
    readonly outDir: string;
    /**
     * Each component whose clients read part of its props: whether its root renders a view, and
     * whether that view renders the client its bundle registers by the client's stem (`resolves`).
     */
    readonly clients: readonly {
      readonly id: string;
      readonly view: boolean;
      readonly resolves?: boolean;
    }[];
  },
): string {
  const { buildId, clients, config, outDir } = build;
  const named = (file: string): string =>
    path.relative(consumers.root, file).split(path.sep).join('/');
  const resolutions = [...consumers.imports.resolutions];
  for (const { id, resolves, view } of clients) {
    const name = path.basename(id);
    const root = named(path.join(outDir, `${id}.root.tsx`));
    const client = named(path.join(outDir, `${id}.client.tsx`));
    if (view) {
      resolutions.push({ file: client, from: root, request: `./${name}.client.tsx` });
      if (resolves === true)
        resolutions.push({ file: client, from: root, request: `./${name}.client` });
    } else resolutions.push({ file: client, from: root, request: `./${name}.client` });
  }
  const record: PropertyBuildRecord = {
    // First: what tells it from another's file of its name.
    generatedBy: WRITER,
    buildId,
    config: path.relative(outDir, config).split(path.sep).join('/'),
    propertyImports: {
      files: consumers.imports.files,
      requests: consumers.imports.requests,
      resolutions: unique(resolutions).toSorted(byResolution),
    },
    root: path.relative(outDir, consumers.root).split(path.sep).join('/') || '.',
    version: VERSION,
  };
  return `${JSON.stringify(record, null, 2)}\n`;
}

/** `resolutions` once each, by their importer and request. */
function unique(resolutions: readonly PropertyResolution[]): PropertyResolution[] {
  const each = new Map<string, PropertyResolution>();
  for (const resolution of resolutions) {
    each.set(`${resolution.from}\0${resolution.request}`, resolution);
  }
  return [...each.values()];
}

/** Whether `value` is a list of resolutions, each of three texts. */
function isResolutions(value: unknown): value is PropertyResolution[] {
  return (
    Array.isArray(value) &&
    value.every((each: unknown) => {
      const resolution = each as Partial<Record<keyof PropertyResolution, unknown>> | null;
      return (
        typeof resolution?.from === 'string' &&
        typeof resolution.request === 'string' &&
        typeof resolution.file === 'string'
      );
    })
  );
}

/** Whether `value` is a list of text. */
function isTexts(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((each) => typeof each === 'string');
}

/** The record of the build written into `outDir`, if one is there, of this form. */
export function readPropertyBuild(outDir: string): PropertyBuildRecord | undefined {
  let data: unknown;
  try {
    const text = readFileSync(path.join(outDir, PROPERTY_BUILD_FILE), 'utf8');
    if (!isPropertyBuildText(text)) return undefined;
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  const record = data as Partial<Record<keyof PropertyBuildRecord, unknown>> | null;
  const imports = record?.propertyImports as Partial<
    Record<'files' | 'requests' | 'resolutions', unknown>
  > | null;
  if (
    record?.version !== VERSION ||
    typeof record.buildId !== 'string' ||
    record.buildId === '' ||
    typeof record.root !== 'string' ||
    typeof record.config !== 'string' ||
    !isTexts(imports?.files) ||
    !isTexts(imports.requests) ||
    !isResolutions(imports.resolutions)
  )
    return undefined;
  return {
    buildId: record.buildId,
    config: record.config,
    generatedBy: WRITER,
    propertyImports: {
      files: imports.files,
      requests: imports.requests,
      resolutions: imports.resolutions.map(({ file, from, request }) => ({ file, from, request })),
    },
    root: record.root,
    version: VERSION,
  };
}
