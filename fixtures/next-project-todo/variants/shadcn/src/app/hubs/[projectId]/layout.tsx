import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';

/** What renders around a project's public hub: the way back, a link drawn as a button. */
export default function HubLayout({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <>
      <Button asChild size="sm" variant="ghost">
        <Link data-testid="hub-back" href="/">
          <ArrowLeft />
          トップへ戻る
        </Link>
      </Button>
      {children}
    </>
  );
}
