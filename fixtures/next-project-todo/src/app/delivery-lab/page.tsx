import Link from 'next/link';
import { Suspense } from 'react';

import {
  HUB_DESTINATIONS,
  NAVIGATION_MODES,
  linkPrefetch,
  navigationMode,
} from '@/delivery-navigation';

type Search = Readonly<Record<string, string | string[] | undefined>>;

/** The only new page: it does not fetch a board or call an internal delivery API. */
async function DeliveryLinks({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const query = await searchParams;
  const mode = navigationMode(query['mode']);

  return (
    <main data-testid="delivery-lab" data-prefetch-mode={mode}>
      <h1>Hub への移動</h1>
      <p>
        同じ Hub を通常のリンクで開きます。公開資格とメンバー資格は、移動先が確認します。
      </p>
      <nav aria-label="先読みの方法">
        {NAVIGATION_MODES.map(candidate => (
          <Link
            key={candidate}
            href={`/delivery-lab?mode=${candidate}`}
            prefetch={false}
            aria-current={mode === candidate ? 'page' : undefined}
            data-testid={`mode-${candidate}`}
          >
            {candidate === 'off' ? '先読みなし' : candidate === 'auto' ? '標準の先読み' : '全体を先読み'}
          </Link>
        ))}
      </nav>
      <p>
        この表示で使う先読み: <strong>{mode}</strong>
      </p>
      <ul>
        {HUB_DESTINATIONS.map(destination => (
          <li key={destination.key}>
            <Link
              href={destination.href}
              prefetch={linkPrefetch(mode)}
              data-testid={`open-${destination.key}`}
            >
              {destination.label}
            </Link>
          </li>
        ))}
      </ul>
      <p>
        戻る・進むはブラウザーの履歴操作を使います。
        各モードの比較は、新しいブラウザーコンテキストから始めます。
      </p>
    </main>
  );
}

/** Request query access belongs below a normal Suspense boundary with Cache Components. */
export default function DeliveryLab({ searchParams }: { searchParams: Promise<Search> }) {
  return (
    <Suspense fallback={<p role="status">移動先を読み込み中...</p>}>
      <DeliveryLinks searchParams={searchParams} />
    </Suspense>
  );
}
