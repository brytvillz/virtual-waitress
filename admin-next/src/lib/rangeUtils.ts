export type Range = 'today' | 'last7' | 'last30' | 'thismonth' | 'lastmonth';

// Derive today's business_day date string from ends_at timestamptz.
// Subtracting 12 h from ends_at gives a moment that falls on the
// correct local calendar date for all timezones where business_day_start
// is between 00:00 and 12:00 local time.
export function todayBdFromWindow(endsAt: string): string {
  return new Date(new Date(endsAt).getTime() - 12 * 3600 * 1000)
    .toISOString()
    .split('T')[0];
}

// Derive today's date string using the venue's IANA timezone.
// en-CA locale gives YYYY-MM-DD, which matches business_day format.
export function todayFromTimezone(tz: string): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: tz });
}

export function getRangeDates(range: Range, todayBd: string): { startDate: string; endDate: string } {
  const today = new Date(todayBd + 'T12:00:00Z');
  switch (range) {
    case 'today':
      return { startDate: todayBd, endDate: todayBd };
    case 'last7': {
      const start = new Date(today);
      start.setUTCDate(start.getUTCDate() - 6);
      return { startDate: start.toISOString().split('T')[0], endDate: todayBd };
    }
    case 'last30': {
      const start = new Date(today);
      start.setUTCDate(start.getUTCDate() - 29);
      return { startDate: start.toISOString().split('T')[0], endDate: todayBd };
    }
    case 'thismonth': {
      const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
      return { startDate: start.toISOString().split('T')[0], endDate: todayBd };
    }
    case 'lastmonth': {
      const y = today.getUTCFullYear();
      const m = today.getUTCMonth();
      return {
        startDate: new Date(Date.UTC(y, m - 1, 1)).toISOString().split('T')[0],
        endDate:   new Date(Date.UTC(y, m,     0)).toISOString().split('T')[0],
      };
    }
  }
}

export function buildDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const cur = new Date(startDate + 'T12:00:00Z');
  const end = new Date(endDate   + 'T12:00:00Z');
  while (cur <= end) {
    dates.push(cur.toISOString().split('T')[0]);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

// Lowercase label for chart subtitles and section headings.
// Pass todayBd to get the actual month name for thismonth/lastmonth.
export function rangeLabel(range: Range, todayBd?: string): string {
  if (range === 'today')  return 'today';
  if (range === 'last7')  return 'last 7 days';
  if (range === 'last30') return 'last 30 days';
  if (range === 'thismonth') {
    if (todayBd) {
      return new Date(todayBd + 'T12:00:00Z')
        .toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })
        .toLowerCase();
    }
    return 'this month';
  }
  // lastmonth
  if (todayBd) {
    const d = new Date(todayBd + 'T12:00:00Z');
    d.setUTCMonth(d.getUTCMonth() - 1);
    return d.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }).toLowerCase();
  }
  return 'last month';
}

// Capitalised label for the range selector buttons.
export function rangeButtonLabel(range: Range, todayBd: string): string {
  if (range === 'today')  return 'Today';
  if (range === 'last7')  return 'Last 7 days';
  if (range === 'last30') return 'Last 30 days';
  if (range === 'thismonth') {
    return new Date(todayBd + 'T12:00:00Z')
      .toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
  }
  // lastmonth
  const d = new Date(todayBd + 'T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
}

function fmtDate(isoDate: string): string {
  return new Date(isoDate + 'T12:00:00Z')
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// Short display of the date span covered by a range.
// e.g. "5 Dec" or "29 Nov to 5 Dec"
export function rangeDateDisplay(startDate: string, endDate: string): string {
  return startDate === endDate
    ? fmtDate(startDate)
    : `${fmtDate(startDate)} to ${fmtDate(endDate)}`;
}

export function getTickFormatter(range: Range): (d: string) => string {
  if (range === 'today') return () => 'Today';
  if (range === 'last7') {
    return (d: string) =>
      new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short' });
  }
  // last30, thismonth, lastmonth: show day-of-month number
  return (d: string) => String(new Date(d + 'T12:00:00Z').getUTCDate());
}
