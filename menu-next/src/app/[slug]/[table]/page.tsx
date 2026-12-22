import { notFound } from 'next/navigation';
import MenuApp from '@/components/MenuApp';
import { fontStylesheetForTheme, resolveMenuTheme } from '@/lib/menuFonts';

type Props = { params: Promise<{ slug: string; table: string }> };

async function getMenuTheme(slug: string) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) return resolveMenuTheme(null);
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/restaurants?slug=eq.${encodeURIComponent(slug)}&select=menu_theme&limit=1`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
        },
        cache: 'no-store',
      },
    );
    if (!res.ok) return resolveMenuTheme(null);
    const rows = (await res.json()) as Array<{ menu_theme?: string | null }>;
    return resolveMenuTheme(rows[0]?.menu_theme);
  } catch {
    return resolveMenuTheme(null);
  }
}

export default async function MenuPage({ params }: Props) {
  const { slug, table } = await params;

  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) notFound();
  const tableNum = parseInt(table, 10);
  if (!Number.isInteger(tableNum) || tableNum < 1 || tableNum > 999) notFound();

  const theme = await getMenuTheme(slug);

  const fontHref = fontStylesheetForTheme(theme);

  return (
    <>
      <link id="menu-font-stylesheet" rel="stylesheet" href={fontHref} media="print" />
      <script
        dangerouslySetInnerHTML={{
          __html: `(function(){var l=document.getElementById('menu-font-stylesheet');if(!l)return;function show(){l.media='all';}if(l.sheet){show();}else{l.addEventListener('load',show);}})();`,
        }}
      />
      <MenuApp slug={slug} table={String(tableNum)} />
    </>
  );
}
