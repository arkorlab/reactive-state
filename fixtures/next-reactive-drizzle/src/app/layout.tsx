import './globals.css';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { SessionButtons } from '@/components/session-buttons';

export const metadata = {
  title: 'Team tasks',
  description: 'A task board whose Drizzle tables in PGlite the reactive-state authority follows.',
};

export default function RootLayout({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <html lang="en">
      <body>
        <nav aria-label="Demo" className="demo">
          <Link href="/">Projects</Link>
          <SessionButtons />
        </nav>
        {children}
      </body>
    </html>
  );
}
