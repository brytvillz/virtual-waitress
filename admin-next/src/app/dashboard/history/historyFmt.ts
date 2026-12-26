export function fmt(n: number) {
  return '₦' + Number(n).toLocaleString('en-NG');
}
export function fmtDate(iso: string) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-NG', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });
}
export function isoToday() {
  return new Date().toLocaleDateString('sv-SE');
}
export function isoDaysAgo(n: number) {
  const d = new Date(); d.setDate(d.getDate() - n);
  return d.toLocaleDateString('sv-SE');
}
