'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useState, useTransition } from 'react';

/**
 * The fixture's people, chosen without a password, as the demo's buttons chose them: a fixture's
 * sign-in, through its own route, which anyone may ask to sign in as anyone.
 */
const USERS = [
  { id: 'alice', label: 'Alice としてサインイン' },
  { id: 'bob', label: 'Bob としてサインイン' },
  { id: 'carol', label: 'Carol としてサインイン' },
] as const;

/** The fixture's own sign-in route (`src/app/api/fixture/own-session/route.ts`). */
const SIGN_IN_ROUTE = '/api/fixture/own-session';

async function messageOf(response: Response): Promise<string> {
  try {
    const { error } = (await response.json()) as { readonly error?: unknown };
    return typeof error === 'string' ? error : `HTTP ${String(response.status)}`;
  } catch {
    return `HTTP ${String(response.status)}`;
  }
}

/** Asks the sign-in route to sign in (`POST`, with the person) or out (`DELETE`): why it refused. */
async function refusalOf(method: 'DELETE' | 'POST', body?: unknown): Promise<string | undefined> {
  const response = await fetch(
    SIGN_IN_ROUTE,
    body === undefined
      ? { method }
      : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, method },
  );
  return response.ok ? undefined : messageOf(response);
}

/**
 * Signs in as one of the fixture's people, or out, through the application's own sign-in; either
 * renders the page again for the session the browser holds then.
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
