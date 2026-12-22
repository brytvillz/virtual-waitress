// The five customer menu designs. Font files are self-hosted in
// public/fonts and declared in app/fonts.css; only the families used by the
// venue's design are requested by the browser.

export const MENU_THEMES = [
  'poolside-pop',
  'vinyl-lounge',
  'neon-marquee',
  'after-hours-editorial',
  'acid-brutalist',
] as const;

export type MenuTheme = (typeof MENU_THEMES)[number];

export function resolveMenuTheme(value: string | null | undefined): MenuTheme {
  return MENU_THEMES.includes(value as MenuTheme) ? (value as MenuTheme) : 'poolside-pop';
}
