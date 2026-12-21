import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, type Application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const NAMES = ['proxy.ts', 'middleware.ts'] as const;
const KINDS = ['directory', 'directory-link', 'file', 'file-link', 'missing-link'] as const;
type Kind = (typeof KINDS)[number];
const PROXY = 'export default function proxy() { return new Response(); }';

const CASES = NAMES.flatMap((name) => KINDS.map((kind) => ({ kind, name })));

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

/** A convention candidate with the filesystem kind this case supplies. */
function prepared(app: Application, name: string, kind: Kind): void {
  const file = path.join(app.src, name);
  const target = path.join(app.src, 'convention-target');
  switch (kind) {
    case 'directory': {
      mkdirSync(file);
      break;
    }
    case 'directory-link': {
      mkdirSync(target);
      symlinkSync(target, file, 'dir');
      break;
    }
    case 'file': {
      writeFileSync(file, PROXY);
      break;
    }
    case 'file-link': {
      writeFileSync(target, PROXY);
      symlinkSync(target, file, 'file');
      break;
    }
    case 'missing-link': {
      symlinkSync(target, file, 'file');
      break;
    }
  }
}

describe('proxy convention file candidates', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('classifies $name as a $kind', async ({ kind, name }) => {
    const app = await application();
    apps.push(app);
    prepared(app, name, kind);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    const shared = kind !== 'file' && kind !== 'file-link';

    expect(board).toMatchObject({ shared });
    expect(board?.private !== undefined).toBe(!shared);
  });
});
