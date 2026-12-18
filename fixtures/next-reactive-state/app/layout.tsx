import './globals.css';
import type { ReactNode } from 'react';

export const metadata = {
  title: 'useReactiveState',
  description: 'Compiled React components whose state an authority owns.',
};

export default function RootLayout({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <html lang="en">
      <body>
        <header>
          <a className="brand" href="/">
            ◈ <span>Reactive State</span>
            <small>NEXT / LOCAL</small>
          </a>
          <nav>
            <a href="/todos">TodoEditor</a>
            <a href="/public">Public page ↗</a>
            <a href="/public/streamed">Streamed ↗</a>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
