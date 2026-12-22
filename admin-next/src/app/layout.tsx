import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Virtual Waitress — Dashboard",
  description: "Manage your business with Virtual Waitress",
};

const PRODUCTION_REF = 'rewdizxixvfytxnkcjyh';

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const projectRef = supabaseUrl.match(/^https:\/\/([a-z0-9]+)\.supabase\.co/i)?.[1] ?? 'unknown';
  const isProduction = projectRef === PRODUCTION_REF;

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        {/* Apply saved theme before first paint to prevent flash of dark. */}
        <script dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem('vw_theme_pref');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t);}catch(e){}` }} />
      </head>
      <body className="min-h-full flex flex-col">
        {!isProduction && (
          <div
            role="status"
            className="sticky top-0 z-[100] flex items-center justify-center gap-2 bg-amber-500 px-3 py-1.5 text-center text-xs font-bold uppercase tracking-wide text-black shadow-md"
          >
            Non-production database · {projectRef}
          </div>
        )}
        {children}
      </body>
    </html>
  );
}
