'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useState, useTransition } from 'react';

/** The demo's users, chosen without a password on a page served to this machine alone. */
const USERS = [
  { id: 'alice', label: 'Sign in as Alice', appearance: undefined },
  { id: 'bob', label: 'Sign in as Bob', appearance: 'secondary' },
] as const;

async function messageOf(response: Response): Promise<string> {
  try {
    const { error } = (await response.json()) as { readonly error?: unknown };
    return typeof error === 'string' ? error : `HTTP ${String(response.status)}`;
  } catch {
    return `HTTP ${String(response.status)}`;
  }
}

/** Posts to one of the application's routes; answers why it was refused, or nothing. */
async function post(path: string, body: unknown): Promise<string | undefined> {
  try {
    const response = await fetch(path, {
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });
    return response.ok ? undefined : await messageOf(response);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Signs in as one of the demo's users; a sign-in renders the page again for the new session. Bob's
 * access to the counter is the counter's owner's to give and take, in a compiled component of its
 * own (`CounterAccess`), which only the owner's session renders.
 */
export function SessionButtons(): ReactNode {
  const router = useRouter();
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();
  const signIn = (user: string): void => {
    startTransition(async () => {
      const refusal = await post('/api/reactive-state/session', { user });
      setError(refusal ?? '');
      if (refusal === undefined) {
        router.refresh();
      }
    });
  };
  return (
    <section className="session" aria-busy={pending}>
      <div className="buttons">
        {USERS.map(({ appearance, id, label }) => {
          return (
            <button
              className={appearance}
              data-testid={`sign-in-${id}`}
              key={id}
              type="button"
              onClick={() => {
                signIn(id);
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
      {error !== '' && (
        <p className="notice" data-testid="session-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
