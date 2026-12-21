import './globals.css';
import { ClipboardList, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';

import { SessionButtons } from '@/fixture/session-buttons';
import { cn } from '@/lib/utils';

export const metadata = {
  title: 'Project Todo',
  description: 'Reactive components whose state an authority owns: lists, counts and editors.',
};

/** The fixture's frame, as an application of shadcn/ui writes one: its `cn`, and icons of Lucide. */
export default function RootLayout({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <html lang="ja">
      <body className={cn('min-h-screen bg-background font-sans antialiased')}>
        <nav aria-label="デモ" className={cn('demo', 'flex items-center gap-4 border-b')}>
          <a className="inline-flex items-center gap-2" href="/projects/p1?filter=all&todo=t1">
            <ClipboardList className="size-4" />
            開発 (p1)
          </a>
          <a className="inline-flex items-center gap-2" href="/projects/p2?filter=all">
            <Wrench className="size-4" />
            運用 (p2)
          </a>
          <SessionButtons />
        </nav>
        {children}
      </body>
    </html>
  );
}
