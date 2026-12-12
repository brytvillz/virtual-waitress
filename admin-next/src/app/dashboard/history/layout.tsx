import { redirect } from 'next/navigation';
import HistoryShell from './HistoryShell';

export const metadata = { title: 'History — Virtual Waitress' };

export default function HistoryLayout({ children }: { children: React.ReactNode }) {
  return <HistoryShell>{children}</HistoryShell>;
}
