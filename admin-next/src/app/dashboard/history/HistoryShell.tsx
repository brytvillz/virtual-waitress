'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/dashboard/history',          label: 'Overview', exact: true },
  { href: '/dashboard/history/waiters',  label: 'Waiters' },
  { href: '/dashboard/history/bar',      label: 'Bar' },
  { href: '/dashboard/history/payments', label: 'Payments' },
];

export default function HistoryShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="p-6 max-w-5xl">
      <h1 className="text-foreground text-xl font-semibold mb-4">History</h1>
      <nav className="flex gap-1 mb-6 border-b border-[var(--ad-border)] pb-0">
        {TABS.map(({ href, label, exact }) => {
          const active = exact
            ? pathname === href
            : pathname === href || pathname.startsWith(href + '/');
          return (
            <Link
              key={href}
              href={href}
              className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors -mb-px border-b-2 ${
                active
                  ? 'text-foreground border-brand'
                  : 'text-ad-muted border-transparent hover:text-ad-muted-hi'
              }`}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}
