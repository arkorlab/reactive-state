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
