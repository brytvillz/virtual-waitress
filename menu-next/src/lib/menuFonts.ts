// Per-design font stylesheets. Only the families and weights each design
// actually uses are requested. display=swap keeps fallback text readable while
// the web font is still downloading.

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

const FONT_QUERY: Record<MenuTheme, string> = {
  // Display: Fraunces 700 only. Body: Nunito 400, 600, 700, 800, 900.
  'poolside-pop': 'family=Fraunces:opsz,wght@9..144,700&family=Nunito:wght@400;600;700;800;900',
  // Display: Instrument Serif regular (roman only). Body: DM Sans 400, 600, 700, 800, 900.
  'vinyl-lounge': 'family=DM+Sans:opsz,wght@9..40,400;9..40,600;9..40,700;9..40,800;9..40,900&family=Instrument+Serif:ital@0',
  // Display: Bebas Neue 400. Body: Space Grotesk 400, 600, 700.
  'neon-marquee': 'family=Bebas+Neue&family=Space+Grotesk:wght@400;600;700',
  // Display: Playfair Display 600, 700. Body: Inter 400, 600, 700, 800, 900.
  'after-hours-editorial': 'family=Inter:wght@400;600;700;800;900&family=Playfair+Display:wght@600;700',
  // Display: Anton 400. Body: Space Mono 400, 700.
  'acid-brutalist': 'family=Anton&family=Space+Mono:wght@400;700',
};

export function fontStylesheetForTheme(theme: MenuTheme): string {
  return `https://fonts.googleapis.com/css2?${FONT_QUERY[theme]}&display=swap`;
}
