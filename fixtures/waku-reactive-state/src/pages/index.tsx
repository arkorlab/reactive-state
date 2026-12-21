import type { ReactNode } from 'react';

import Counter from '@/components/counter.reactive';
import Profile from '@/components/profile.reactive';
import Titled from '@/components/titled.reactive';

export default function Page(): ReactNode {
  return (
    <main>
      <Counter start={3} label="Clicks" />
      <Titled initial="Draft" />
      <Profile user={{ email: 'ada@example.com', name: 'Ada' }} />
    </main>
  );
}

// Rendered as each request comes: the server's bundle renders it.
export const getConfig = (): Promise<{ readonly render: 'dynamic' }> =>
  Promise.resolve({ render: 'dynamic' });
