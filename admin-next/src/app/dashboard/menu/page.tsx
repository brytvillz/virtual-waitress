'use client';

import { useEffect, useState } from 'react';
import MenuEditorPage from '@/components/menu/MenuEditorPage';
import FlyersEventsPanel from '@/components/menu/FlyersEventsPanel';
import MenuDesignPanel from '@/components/menu/MenuDesignPanel';

type Tab = 'editor' | 'flyers' | 'design';

export default function MenuPage() {
  const [tab, setTab] = useState<Tab>('editor');

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'editor' || t === 'flyers' || t === 'design') setTab(t);
  }, []);

  function go(next: Tab) {
    setTab(next);
    window.history.replaceState(null, '', next === 'editor' ? '/dashboard/menu' : `/dashboard/menu?tab=${next}`);
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'editor', label: 'Menu editor' },
    { key: 'flyers', label: 'Flyers & events' },
    { key: 'design', label: 'Menu design' },
  ];

  return (
    <div>
      <div className="px-4 sm:px-8 pt-6 max-w-4xl mx-auto">
        <div className="flex -mx-4 sm:mx-0 px-4 sm:px-0 border-b border-[var(--ad-border)] overflow-x-auto">
          {tabs.map(t => (
            <button
              key={t.key}
              type="button"
              onClick={() => go(t.key)}
              className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors -mb-px ${
                tab === t.key ? 'border-brand text-foreground' : 'border-transparent text-ad-muted hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'editor' && <MenuEditorPage />}
      {tab === 'flyers' && <FlyersEventsPanel />}
      {tab === 'design' && <MenuDesignPanel />}
    </div>
  );
}
