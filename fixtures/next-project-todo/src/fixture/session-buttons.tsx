'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useState, useTransition } from 'react';

/** The demo's users, chosen without a password on a page served to this machine alone. */
const USERS = [
  { id: 'alice', label: 'Alice としてサインイン' },
  { id: 'bob', label: 'Bob としてサインイン' },
  { id: 'carol', label: 'Carol としてサインイン' },
] as const;

/** The route the compile writes for the application (`api/reactive-state/[...path]`). */
const SESSION_ROUTE = '/api/reactive-state/session';

async function messageOf(response: Response): Promise<string> {
  try {
    const { error } = (await response.json()) as { readonly error?: unknown };
    return typeof error === 'string' ? error : `HTTP ${String(response.status)}`;
  } catch {
    return `HTTP ${String(response.status)}`;
  }
}

/** Asks the session route to sign in (`POST`, with the user) or out (`DELETE`): why it refused. */
async function refusalOf(method: 'DELETE' | 'POST', body?: unknown): Promise<string | undefined> {
  const response = await fetch(
    SESSION_ROUTE,
    body === undefined
      ? { method }
      : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, method },
  );
  return response.ok ? undefined : messageOf(response);
}

/**
 * Signs in as one of the demo's users, or out; either renders the page again for the session the
 * browser holds then.
 */
export function SessionButtons(): ReactNode {
  const router = useRouter();
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();
  const asked = (method: 'DELETE' | 'POST', body?: unknown): void => {
    startTransition(async () => {
      try {
        const refusal = await refusalOf(method, body);
        setError(refusal ?? '');
        if (refusal === undefined) {
          router.refresh();
        }
      } catch (error_) {
        setError(error_ instanceof Error ? error_.message : String(error_));
      }
    });
  };
  return (
    <span className="session" aria-busy={pending}>
      {USERS.map(({ id, label }) => {
        return (
          <button
            data-testid={`sign-in-${id}`}
            key={id}
            type="button"
            onClick={() => {
              asked('POST', { user: id });
            }}
          >
            {label}
          </button>
        );
      })}
      <button
        data-testid="sign-out"
        type="button"
        onClick={() => {
          asked('DELETE');
        }}
      >
        サインアウト
      </button>
      {error !== '' && (
        <span data-testid="session-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
