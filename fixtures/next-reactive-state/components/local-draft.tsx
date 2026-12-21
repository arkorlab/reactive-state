'use client';

import { type ReactNode, useState } from 'react';

/** State of the page's own, beside the authority's: kept through every live update. */
export function LocalDraft(): ReactNode {
  const [draft, setDraft] = useState('');
  return (
    <section className="card">
      <h2>Local draft</h2>
      <textarea
        data-testid="draft"
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
      />
      <p className="muted">Kept through every live update.</p>
    </section>
  );
}
