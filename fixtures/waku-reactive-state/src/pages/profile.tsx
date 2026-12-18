import type { ReactNode } from 'react';

import Profile from '@/components/profile.reactive';

export default function ProfilePage(): ReactNode {
  return (
    <main>
      <Profile user={{ email: 'grace@example.com', name: 'Grace' }} />
    </main>
  );
}

// Rendered as the build ends, of the server's bundle as it wrote it: its page and its RSC payload
// are files the build writes.
export const getConfig = (): Promise<{ readonly render: 'static' }> =>
  Promise.resolve({ render: 'static' });
