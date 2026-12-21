'use client';

import 'client-only';
import { Check, Link2 } from 'lucide-react';
import { useState } from 'react';

import { cn } from '@/lib/utils';

/** Copies the address of the page it stands on; what it copies is the browser's alone to know. */
export default function CopyLink({ className }: { className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-testid="copy-link"
      className={cn('inline-flex items-center gap-2 text-sm', copied && 'text-green-700', className)}
      onClick={async () => {
        await navigator.clipboard.writeText(window.location.href);
        setCopied(true);
      }}
    >
      {copied ? <Check className="size-4" /> : <Link2 className="size-4" />}
      {copied ? 'コピーしました' : 'リンクをコピー'}
    </button>
  );
}
