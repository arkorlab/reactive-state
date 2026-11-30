import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { relativeSpecifier } from '../src/compiler/emit-app.ts';
import { writeAuthorityModule } from '../src/next/authority-module.ts';

/**
 * The specifier one generated module imports another by is a relative path, always begun by `./`
 * or `../`: a folder whose name begins with a dot (`.reactive`, the default `out`) is a folder
 * beside the importer, not a way up from it, and a path that does not begin so is a package's.
 */

const projects: string[] = [];

describe('relativeSpecifier', () => {
  it.each([
    ['/p/host.mjs', '/p/.reactive/durable-object.mjs', "'./.reactive/durable-object.mjs'"],
    ['/p/host.mjs', '/p/generated/durable-object.mjs', "'./generated/durable-object.mjs'"],
    ['/p/host.mjs', '/p/..hidden/durable-object.mjs', "'./..hidden/durable-object.mjs'"],
    ['/p/sub/host.mjs', '/p/.reactive/durable-object.mjs', "'../.reactive/durable-object.mjs'"],
    ['/p/.reactive/host.mjs', '/p/.reactive/durable-object.mjs', "'./durable-object.mjs'"],
  ])('writes %s importing %s as %s', (from, to, specifier) => {
    expect(relativeSpecifier(from, to)).toBe(specifier);
  });
});

describe('the module a host imports the authority’s object from, at the root of the application', () => {
  afterEach(() => {
    for (const dir of projects.splice(0)) rmSync(dir, { force: true, recursive: true });
  });

  it('re-exports the object of the default `out` by a path a host can load', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'reactive-state-authority-specifier-'));
    projects.push(dir);
    mkdirSync(path.join(dir, '.reactive'));
    writeFileSync(
      path.join(dir, '.reactive/durable-object.mjs'),
      'export const ReactiveAuthority = class {};\n',
    );
    const placed = { outDir: path.join(dir, '.reactive'), projectDir: dir };

    const changed = writeAuthorityModule(placed, { REACTIVE_AUTHORITY_MODULE: 'host-entry.mjs' });
    const loaded = (await import(pathToFileURL(path.join(dir, 'host-entry.mjs')).href)) as Record<
      string,
      unknown
    >;

    expect(changed).toBe(true);
    expect(Object.keys(loaded)).toStrictEqual(['ReactiveAuthority']);
  });
});
