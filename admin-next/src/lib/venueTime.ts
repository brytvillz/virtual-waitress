function safeTimeZone(tz: string | null | undefined): string | undefined {
  if (!tz) return undefined;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

export function fmtVenueTime(iso: string, tz: string | null | undefined): string {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: '2-digit', minute: '2-digit',
    timeZone: safeTimeZone(tz),
  });
}

export function fmtVenueDateShort(iso: string, tz: string | null | undefined): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric',
    timeZone: safeTimeZone(tz),
  });
}

export function fmtVenueDateFull(tz: string | null | undefined): string {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long', day: 'numeric', month: 'long',
    timeZone: safeTimeZone(tz),
  });
}

export function venueTimeAgo(iso: string, tz: string | null | undefined): string {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  return fmtVenueTime(iso, tz);
}
