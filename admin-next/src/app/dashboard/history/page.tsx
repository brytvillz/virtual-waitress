import { redirect } from 'next/navigation';

export default function HistoryIndex() {
  redirect('/dashboard/history/waiters');
}
