import { PGlite } from '@electric-sql/pglite';
import { onTestFinished } from 'vitest';

/** The initialized, empty PostgreSQL data directory for this test file. */
const template: { data?: Promise<Blob> } = {};

async function emptyDataDir(): Promise<Blob> {
  try {
    await using pg = await PGlite.create();
    return await pg.dumpDataDir('none');
  } catch (error) {
    delete template.data;
    throw error;
  }
}

/** A fresh PGlite with its own session and catalog, closed when the test finishes. */
export async function isolatedPGlite(): Promise<PGlite> {
  template.data ??= emptyDataDir();
  const pg = await PGlite.create({ loadDataDir: await template.data });
  onTestFinished(async () => {
    await pg.close();
  });
  return pg;
}
