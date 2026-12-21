import { type ChildProcess, spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * What the suites of the frameworks' fixtures run (`test/bundlers/`): a fixture's own command — its
 * build, its server — as its `package.json` names it, and the page its server answers. Each command
 * is bounded: a build that runs past its time is stopped, a server that answers nothing in time is
 * stopped, and each request is given up past its own, so no suite waits on one for ever, and no
 * command outlives its test.
 */

/** How long a build may run, a server take to answer, and a request take. */
const TIMES = { build: 240_000, interval: 250, request: 30_000, starting: 90_000 } as const;

/** What a command said, both streams together, and how it ended. */
export interface Ran {
  readonly code: number | null;
  readonly output: string;
}

/** A port no one holds. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => {
    server.close(resolve);
  });
  return port;
}

/** The environment a fixture's command runs in: this one's, of no colour, and `more`. */
function environmentOf(more: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    CI: '1',
    FORCE_COLOR: '0',
    NO_COLOR: '1',
    WRANGLER_SEND_METRICS: 'false',
    ...more,
  };
}

/** A command of a fixture's, by its binary and its arguments. */
interface Command {
  readonly bin: string;
  readonly args: readonly string[];
}

/** A command started: its process, what it said so far, and how it ends. */
interface Started {
  readonly child: ChildProcess;
  readonly output: () => string;
  readonly ended: Promise<number | null>;
}

/** `command` started in `cwd`, what it says gathered, and how it ends: on its close, or its error. */
function started(cwd: string, command: Command, more: Readonly<Record<string, string>>): Started {
  const child = spawn(command.bin, command.args, { cwd, env: environmentOf(more) });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  const ended = new Promise<number | null>((resolve) => {
    // A binary that is not there ends in an error, and in no close.
    child.on('error', (error) => {
      output += `\n${String(error)}`;
      resolve(null);
    });
    child.on('close', resolve);
  });
  return { child, ended, output: () => output };
}

/** Whether `child` ended, by its code or by a signal. */
function hasEnded(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

/** Stops `child`, and waits for it to end. */
async function stopped({ child, ended }: Started): Promise<void> {
  if (hasEnded(child)) return;
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  await ended;
  clearTimeout(timer);
}

/** Runs the binary `bin` of the fixture at `cwd` with `args` to its end, stopped past its time. */
export async function ran(
  cwd: string,
  command: Command,
  more: Readonly<Record<string, string>> = {},
): Promise<Ran> {
  const { child, ended, output } = started(cwd, command, more);
  const timer = setTimeout(() => child.kill('SIGKILL'), TIMES.build);
  const code = await ended;
  clearTimeout(timer);
  return { code, output: output() };
}

/** Takes away what the builds of the fixture at `cwd` wrote (`outputs`): each build starts anew. */
export async function cleaned(cwd: string, outputs: readonly string[]): Promise<void> {
  await Promise.all(
    outputs.map(async (output) => rm(path.join(cwd, output), { force: true, recursive: true })),
  );
}

/** What the server at `url` answers, given up past a request's time. */
export async function fetched(url: string | URL, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(TIMES.request) });
}

/** A fixture's server that answers at `origin`, which `close` stops. */
export interface Served {
  readonly origin: string;
  readonly output: () => string;
  readonly close: () => Promise<void>;
}

/** Whether the server at `origin` answers `/`, of a short wait. */
async function answers(origin: string): Promise<boolean> {
  try {
    const response = await fetch(`${origin}/`, { signal: AbortSignal.timeout(5000) });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Starts the server `command` of the fixture at `cwd` on `port`, and answers once its `/` answers:
 * refused, with what it said, where it ends first or answers nothing in time, and stopped then.
 */
export async function served(
  cwd: string,
  command: Command,
  port: number,
  more: Readonly<Record<string, string>> = {},
): Promise<Served> {
  const server = started(cwd, command, more);
  const origin = `http://127.0.0.1:${port}`;
  const since = Date.now();
  while (!(await answers(origin))) {
    if (hasEnded(server.child)) {
      throw new Error(`The server ended before it answered:\n${server.output()}`);
    }
    if (Date.now() - since > TIMES.starting) {
      await stopped(server);
      throw new Error(`The server answered nothing in time:\n${server.output()}`);
    }
    await delay(TIMES.interval);
  }
  return { close: async () => stopped(server), origin, output: server.output };
}

/** The status of each script the page `html` of `origin` loads, by its path. */
export async function scriptStatuses(
  origin: string,
  html: string,
): Promise<Readonly<Record<string, number>>> {
  const marker = ' src="';
  const sources = html
    .split('<script')
    .slice(1)
    .map((tag) => {
      const head = tag.slice(0, tag.indexOf('>'));
      const at = head.indexOf(marker);
      return at === -1 ? '' : head.slice(at + marker.length, head.indexOf('"', at + marker.length));
    })
    .filter((source) => source !== '');
  const statuses = await Promise.all(
    sources.map(
      async (source) => [source, (await fetched(new URL(source, origin))).status] as const,
    ),
  );
  return Object.fromEntries(statuses);
}
