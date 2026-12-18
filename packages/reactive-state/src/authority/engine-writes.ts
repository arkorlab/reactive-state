import type { FieldReceipt, OperationReceipt } from '../program.ts';
import { HTTP_NOT_FOUND } from '../status.ts';
import { held } from './error-hook.ts';
import { buildMismatch, refusal } from './errors.ts';
import { afterOperation } from './external-engine.ts';
import type { ExternalTail } from './external-tail.ts';
import { writeField } from './fields.ts';
import type { Core } from './model.ts';
import type { OperationFlights } from './operation-flights.ts';
import type { PersonalFresh } from './personal-fresh.ts';
import { fieldOperationOf, operationCallOf } from './requests.ts';

/**
 * The engine's two writes a page sends — one to a field (`writeOf`), one server operation
 * (`operationOf`) — each through the runs of operations (`OperationFlights`), and each followed by
 * a read of the stores' logs where it may have written one, before its answer goes: every user's
 * kept views that read a table through a store are held to that read first (`PersonalFresh`), so
 * that none is answered of what the authority kept from before the write until a read of the logs
 * begun after it is done — the writer's own next render, past the receipt, among them, however
 * long the read takes past the wait.
 */

/** What the engine's writes are made with. */
export interface Writing {
  readonly core: Core;
  /** The runs of server operations, apart from the queue. */
  readonly operations: OperationFlights;
  /** What follows the change logs of the stores the external tables are read through. */
  readonly tail: ExternalTail;
  /** Whether any table is read through a store, whose log an operation may have written to. */
  readonly external: boolean;
  /** What holds the kept views to a read of the logs (`holdAll`). */
  readonly fresh: PersonalFresh;
}

/**
 * One write to a field, as a page's setter sends it (`AuthorityEngine.update`): its receipt, or a
 * refusal. Where a store is followed, its turn may read what the stores' logs hold past what the
 * authority committed (`ExternalTail.unread`), for the memo to answer the binding's path.
 */
export async function writeOf(
  writing: Writing,
  sessionId: unknown,
  request: unknown,
): Promise<FieldReceipt> {
  const operation = fieldOperationOf(request);
  const target = { row: false };
  const toRow = (): void => {
    target.row = true;
  };
  const unread = writing.external ? async () => writing.tail.unread() : undefined;
  // Its faults are told once the wait below is over: a fault's answer is the error itself.
  const told = held(writing.core);
  try {
    return await writing.operations.write(told.core, sessionId, operation.operationId, async () =>
      writeField(told.core, sessionId, operation, { toRow, unread }),
    );
  } finally {
    // The application's triggers logged the row: what read it by other keys than its condition
    // names follows the log, whose read waits for the queue this write held — and no kept view
    // is answered before that read, which the receipt need not wait for.
    if (target.row) writing.fresh.holdAll();
    await afterOperation(writing.tail, target.row, told.flush);
  }
}

/**
 * One server operation (`AuthorityEngine.operate`): its receipt, or its refusal — the first one's,
 * of a resend under its operation id.
 */
export async function operationOf(
  writing: Writing,
  sessionId: unknown,
  request: unknown,
): Promise<OperationReceipt> {
  const call = operationCallOf(request);
  const { registry } = writing.core;
  if (call.build !== registry.buildId) {
    throw buildMismatch();
  }
  const module = registry.operations.get(call.module);
  const operation =
    module !== undefined && Object.hasOwn(module, call.name) ? module[call.name] : undefined;
  if (typeof operation !== 'function') {
    throw refusal(HTTP_NOT_FOUND, 'UNKNOWN_OPERATION', 'There is no such server operation.');
  }
  // Whether the application's code ran: a refusal before it — the session, a reused id — wrote
  // nothing, and is answered at once.
  const code: { ran: boolean } = { ran: false };
  const running = (...args: readonly unknown[]): unknown => {
    code.ran = true;
    return (operation as (...args: readonly unknown[]) => unknown)(...args);
  };
  let receipt: OperationReceipt | undefined;
  // Its faults are told once the wait below is over: a fault's answer is the error itself.
  const told = held(writing.core);
  try {
    receipt = await writing.operations.operate(told.core, sessionId, call, running);
    return receipt;
  } finally {
    // An answer again by its id reads it too: the first may not have read it yet, or was lost.
    // The operation may have written an external table by the application's own SQL, though it
    // failed after: the page its answer renders again reads after the log told of it.
    const read = code.ran || receipt?.deduplicated === true;
    // Before the read begins, which the hold is to: no kept view is answered before it is done.
    if (read && writing.external) writing.fresh.holdAll();
    await afterOperation(writing.tail, read && writing.external, told.flush);
  }
}
