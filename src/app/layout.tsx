import type { Metadata, Viewport } from "next";
import {
  Bungee,
  Bungee_Inline,
  Geist,
  Geist_Mono,
  Oswald,
  Permanent_Marker,
} from "next/font/google";

import { t } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n/server";
import { LocaleProvider } from "@/lib/i18n/provider";

import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Bungee Inline: outlined display-sans mit Inline-Cut. Boardshorts /
// Volcom-Tape-Style. Wird als primary Display-Schrift fuer Headlines via
// `.font-display`, `.font-tape` und Logo-Lockup genutzt.
const bungeeInline = Bungee_Inline({
  variable: "--font-display",
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

// Bungee Regular: solider Block-Counterpart zu Bungee Inline. Fuer kleinere
// Sizes wo Inline zu busy wird (Buttons, Tags, Day-Labels, Stamps). Wird
// via `.font-display-solid` und alias `.font-stencil` genutzt.
const bungee = Bungee({
  variable: "--font-display-solid",
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

// Oswald: condensed sans, Body-Komplement zum Display-Stack. Surf-Magazin-Vibe.
// Nicht primary body — bleibt Geist — aber fuer uppercase-Labels nutzbar.
const oswald = Oswald({
  variable: "--font-oswald",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

// Permanent Marker: handwritten brush — Volcom "Paradise Utopias" Vibe.
// Wird fuer Logo-Wordmark und handwritten Notes genutzt (`.font-brush`).
const permanentMarker = Permanent_Marker({
  variable: "--font-brush",
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

// Statusbar-/Titelbar-Farbe der installierten PWA — navy, passt zum App-Icon.
//
// `viewportFit: "cover"` rendert die App edge-to-edge: ohne das bleibt
// `env(safe-area-inset-*)` auf 0 und Header/Bottom-Nav koennen nicht auf
// Notch bzw. Home-Indicator reagieren. Header und Bottom-Nav respektieren
// die Insets jeweils selbst (padding-top / padding-bottom).
//
// `initialScale: 1` + `width: device-width` halten das Layout deterministisch
// und verhindern den iOS-Auto-Zoom beim Fokussieren kleiner Inputs.
export const viewport: Viewport = {
  themeColor: "#0a1929",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export async function generateMetadata(): Promise<Metadata> {
  // Metadata laeuft pro Request — wir holen die Locale aus den Settings (bzw.
  // der Browser-Sprache fuer Gast-User) und befuellen Title/Description damit
  // das Browser-Tab in der gewuenschten Sprache erscheint.
  const locale = await getServerLocale();
  return {
    title: t(locale, "meta.title"),
    description: t(locale, "meta.description"),
    applicationName: "remote-surf",
    // PWA: macht die App auf iOS Safari als "Zum Home-Bildschirm" installierbar
    // und laesst sie dann im Standalone-Modus (ohne Browser-Chrome) starten.
    appleWebApp: {
      capable: true,
      title: "remote-surf",
      statusBarStyle: "default",
    },
    icons: {
      icon: [
        { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
      apple: "/apple-touch-icon.png",
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getServerLocale();
  return (
    <html
      lang={locale}
      className={`${geistSans.variable} ${geistMono.variable} ${bungeeInline.variable} ${bungee.variable} ${oswald.variable} ${permanentMarker.variable} h-full antialiased`}
    >
      {/* Footer wird bewusst NICHT global gerendert — im eingeloggten
          App-Modus wuerde er mit der fixen Bottom-Nav kollidieren. Die
          Landing-Page (`page.tsx`) rendert ihn nur fuer Gast-User. */}
      <body className="min-h-full flex flex-col text-foreground">
        <LocaleProvider locale={locale}>{children}</LocaleProvider>
      </body>
    </html>
  );
}
