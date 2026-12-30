import { CSPProvider } from "@base-ui/react/csp-provider";
import type { Metadata, Viewport } from "next";
import {
  Bungee,
  Bungee_Inline,
  Geist,
  Oswald,
  Permanent_Marker,
} from "next/font/google";
import { headers } from "next/headers";

import { t } from "@/lib/i18n/dict";
import { LocaleProvider } from "@/lib/i18n/provider";
import { getServerLocale } from "@/lib/i18n/server";
import { NONCE_HEADER } from "@/proxy";

import "./globals.css";

const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const bungee = Bungee({
  variable: "--font-bungee",
  subsets: ["latin"],
  weight: "400",
});
const bungeeInline = Bungee_Inline({
  variable: "--font-bungee-inline",
  subsets: ["latin"],
  weight: "400",
});
const oswald = Oswald({ variable: "--font-oswald", subsets: ["latin"] });
const marker = Permanent_Marker({
  variable: "--font-marker",
  subsets: ["latin"],
  weight: "400",
});

const FONTS = [geist, bungee, bungeeInline, oswald, marker]
  .map((font) => font.variable)
  .join(" ");

export const viewport: Viewport = {
  themeColor: "#0a1929",
  // Lets header and tab bar reach into the safe areas of phones with a notch.
  viewportFit: "cover",
};

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getServerLocale();
  return {
    title: "remote-surf",
    description: t(locale, "meta.description"),
    applicationName: "remote-surf",
    appleWebApp: { capable: true, title: "remote-surf" },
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
}: {
  children: React.ReactNode;
}) {
  const locale = await getServerLocale();
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    <html lang={locale} className={FONTS}>
      <body className="flex min-h-dvh flex-col">
        <CSPProvider nonce={nonce}>
          <LocaleProvider locale={locale}>{children}</LocaleProvider>
        </CSPProvider>
      </body>
    </html>
  );
}
