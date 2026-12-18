import { Globe } from 'lucide-react';
import type { ReactNode } from 'react';
import CopyLink from '@/controls/copy-link';

export default function PublicBoardLayout({ title, children }: {
  title: string;
  children: ReactNode;
}) {
  return (
    <main data-testid="public-board">
      <h1 className="flex items-center gap-2" data-testid="public-title">
        <Globe className="size-5" />
        {title}
      </h1>
      <p>公開された Todo と件数は、変更が確定すると自動的に更新されます。</p>
      <CopyLink className="ml-auto" />
      {children}
    </main>
  );
}
