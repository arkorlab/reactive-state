import { closeSync, mkdtempSync, openSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it, onTestFinished } from 'vitest';

import { aloneOf } from '../src/sql/sqlite/local-d1.ts';

/**
 * The lock two starts of one D1 file take is one lock, whatever the file is named by: a link to it
 * (a `.data/d1.sqlite` that points at a file kept elsewhere) is the same database as its target, and
 * a start by either name waits for the one that holds it.
 */

/** Longer than a start takes to ask again of a lock that is held. */
const HELD_FOR_MS = 400;

describe('the lock of a D1 file', () => {
  it('is one of the file and of a link to it, which a start by the other name waits for', async () => {
    const made = mkdtempSync(path.join(tmpdir(), 'reactive-d1-lock-'));
    onTestFinished(() => {
      rmSync(made, { force: true, recursive: true });
    });
    const file = path.join(made, 'd1.sqlite');
    closeSync(openSync(file, 'w'));
    const link = path.join(made, 'linked.sqlite');
    symlinkSync(file, link);
    const holder = new DatabaseSync(`${file}.lock`);
    holder.exec('BEGIN EXCLUSIVE');
    const ran = { work: false };

    const running = aloneOf(link, async () => {
      ran.work = true;
      await Promise.resolve();
    });
    await sleep(HELD_FOR_MS);
    const whileHeld = ran.work;
    holder.close();
    await running;

    expect({ afterwards: ran.work, whileHeld }).toStrictEqual({
      afterwards: true,
      whileHeld: false,
    });
  });
});
