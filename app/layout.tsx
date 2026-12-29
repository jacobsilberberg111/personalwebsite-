import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { site } from "@/content/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: site.title,
  description: site.description,
  alternates: { canonical: "/" },
  openGraph: { type: "website", url: site.url, title: site.title, description: site.description, siteName: site.name, locale: "en_AU" },
  twitter: { card: "summary_large_image", creator: site.x.handle, title: site.title, description: site.description },
};

export const viewport: Viewport = { themeColor: "#ffffff", width: "device-width", initialScale: 1, viewportFit: "cover" };

/**
 * Runs before first paint. The intro plays once per session, and never for
 * people who asked for less motion (unless they switched it on for this tab) or
 * who followed a link to a section or game.
 * If the script that runs it never arrives, the page uncovers itself.
 */
const introGate = `try{var h=document.documentElement,m=sessionStorage.getItem("motion")=="on";if(m)h.dataset.motion="on";if(!sessionStorage.getItem("intro")&&!location.hash&&(m||!matchMedia("(prefers-reduced-motion: reduce)").matches)){h.dataset.intro="play";setTimeout(function(){if(h.dataset.intro=="play")delete h.dataset.intro},7000)}}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-AU" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: introGate }} />
        <noscript>
          <style>{"[data-motion-bar]{display:none!important}"}</style>
        </noscript>
      </head>
      <body>{children}</body>
    </html>
  );
}
