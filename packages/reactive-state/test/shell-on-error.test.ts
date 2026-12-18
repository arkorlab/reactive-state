import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AuthorityErrorEvent } from '../src/authority/index.ts';
import { SHELL_BACK_ENDS } from './support/back-ends.ts';
import {
  behindCommit,
  DELAYS,
  FAULTS,
  LAUNCH,
  openShells,
  quiet,
  type ShellBackEnd,
  shellOf,
} from './support/shell-fixture.ts';

/**
 * What the application's `onError` is told of a shell's evaluation that faults — behind a commit,
 * behind a navigation, within a resume — once each, as a shared view's render tells it, in place
 * of the authority's log; and the log as it was where there is no hook.
 */

type Told = readonly [unknown, AuthorityErrorEvent];

/** An authority's allowance for one call, and how long each of two steps of one takes. */
const SLOW = { allowance: 200, step: 130 } as const;

function spyOnLog() {
  return vi.spyOn(console, 'error').mockImplementation(() => {
    // What the authority logs, which each test reads.
  });
}

/** The fixture with a hook that keeps what it is told, and its faults and delays put back after. */
async function openTold(backEnd: ShellBackEnd) {
  const told: Told[] = [];
  const opened = await openShells(backEnd, {
    onError: (error, event) => {
      told.push([error, event]);
    },
  });
  onTestFinished(() => {
    DELAYS.contents = 0;
    DELAYS.gate = 0;
    FAULTS.contents = 0;
    FAULTS.part = 0;
    LAUNCH.open = false;
  });
  return { ...opened, told };
}

function eventsOf(told: readonly Told[]): readonly AuthorityErrorEvent[] {
  return told.map(([, event]) => event);
}

function messagesOf(told: readonly Told[]): readonly string[] {
  return told.map(([error]) => (error instanceof Error ? error.message : String(error)));
}

describe.each(SHELL_BACK_ENDS)('onError, of a shell, of $name', (backEnd) => {
  it('is told of the fault of an evaluation a commit asked for, in place of the log', async () => {
    const log = spyOnLog();
    const { ask, operate, sessions, told } = await openTold(backEnd);
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    FAULTS.contents = 1;

    await operate('setNote', 'p1', 'changed');
    await quiet();

    expect(eventsOf(told)).toStrictEqual([{ component: 'components/hub', kind: 'render' }]);
    expect(messagesOf(told)).toStrictEqual(['The contents faulted.']);
    expect(log).not.toHaveBeenCalled();
  });

  it('is told of the fault of an evaluation behind a navigation, in place of the log', async () => {
    const log = spyOnLog();
    const { ask, sessions, told } = await openTold(backEnd);
    const path = '/launches/p1/hub';
    await ask(path, { session: sessions.alice });
    await quiet();
    shellOf(await ask(path, { session: sessions.alice }));
    // A visitor of no session the gate lets past since, by nothing a commit says: the view is
    // evaluated again behind the navigation.
    LAUNCH.open = true;
    FAULTS.contents = 1;

    await ask(path);
    await quiet();

    expect(eventsOf(told)).toStrictEqual([{ component: 'components/launch-hub', kind: 'render' }]);
    expect(messagesOf(told)).toStrictEqual(['The contents faulted.']);
    expect(log).not.toHaveBeenCalled();
  });

  it('is told of the fault of an evaluation within a resume, in place of the log', async () => {
    const log = spyOnLog();
    const { ask, operate, resume, sessions, told } = await openTold(backEnd);
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    FAULTS.contents = 1;
    // Asked as the commit is: queued behind it, before the evaluation the commit has made behind it.
    const resumed = behindCommit(operate('setNote', 'p1', 'changed'), async () =>
      resume(shell, '/hubs/p1', sessions.alice),
    );

    await expect(resumed).resolves.toStrictEqual({ kind: 'moved' });

    await quiet();

    expect(eventsOf(told)).toStrictEqual([{ component: 'components/hub', kind: 'render' }]);
    expect(messagesOf(told)).toStrictEqual(['The contents faulted.']);
    expect(log).not.toHaveBeenCalled();
  });

  it("is told of the fault of a part's render within a resume, which the resume still answers by throwing it, in place of the log", async () => {
    const log = spyOnLog();
    const { ask, resume, sessions, told } = await openTold(backEnd);
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    FAULTS.part = 1;

    await expect(resume(shell, '/hubs/p1', sessions.alice)).rejects.toMatchObject({
      message: 'The workspace faulted.',
    });

    await quiet();

    expect(eventsOf(told)).toStrictEqual([{ component: 'components/hub', kind: 'render' }]);
    expect(messagesOf(told)).toStrictEqual(['The workspace faulted.']);
    expect(log).not.toHaveBeenCalled();
  });

  it('is told nothing of a resume whose allowance ran out as it evaluated the view', async () => {
    const log = spyOnLog();
    const told: Told[] = [];
    const { ask, operate, resume, sessions } = await openShells(backEnd, {
      onError: (error, event) => {
        told.push([error, event]);
      },
      timeoutMs: SLOW.allowance,
    });
    onTestFinished(() => {
      DELAYS.contents = 0;
      DELAYS.gate = 0;
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    // The visitor's admission and the evaluation it makes of the view a commit made dirty: each
    // within the allowance, the two past it.
    DELAYS.contents = SLOW.step;
    DELAYS.gate = SLOW.step;
    const resumed = behindCommit(operate('setNote', 'p1', 'changed'), async () =>
      resume(shell, '/hubs/p1', sessions.alice),
    );

    await expect(resumed).resolves.toStrictEqual({ kind: 'moved' });

    DELAYS.contents = 0;
    DELAYS.gate = 0;
    await quiet();

    // No fault of the render's: the view is evaluated behind the commit, with an allowance of its own.
    expect(told).toStrictEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it('writes the log of each as before without the option', async () => {
    const log = spyOnLog();
    const { ask, operate, resume, sessions } = await openShells(backEnd);
    onTestFinished(() => {
      FAULTS.contents = 0;
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    FAULTS.contents = 1;
    await behindCommit(operate('setNote', 'p1', 'changed'), async () =>
      resume(shell, '/hubs/p1', sessions.alice),
    );
    await quiet();
    FAULTS.contents = 1;
    await operate('setNote', 'p1', 'changed again');
    await quiet();

    // Each line begins so, and goes on with the error and where it was thrown.
    expect(log.mock.calls.map(([line]) => String(line).split('\n', 1)[0])).toStrictEqual([
      'A shell of /hubs/[projectId] failed to render: Error: The contents faulted.',
      'A shared view of /hubs/[projectId] failed to render: Error: The contents faulted.',
    ]);
  });
});
