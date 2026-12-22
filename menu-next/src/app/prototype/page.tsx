import { notFound, redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default function PrototypeIndex() {
  const isPreview = process.env.VERCEL_ENV === 'preview';
  const isDev = process.env.NODE_ENV === 'development';
  if (!isPreview && !isDev) notFound();
  redirect('/prototype/index.html');
}
