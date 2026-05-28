import type { MetadataRoute } from "next";

/**
 * Web-App-Manifest — macht remote-surf als PWA installierbar
 * ("Zum Home-Bildschirm hinzufuegen"). Statisch → von Next gecached.
 *
 * Farben spiegeln das App-Icon (`public/icon-*.png`): navy Hintergrund,
 * damit Splash-Screen und Icon nahtlos zusammenpassen.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "remote-surf",
    short_name: "remote-surf",
    description:
      "Forecast-driven calendar blocking for surfers — surf sessions in Google Calendar.",
    start_url: "/",
    display: "standalone",
    background_color: "#0a1929",
    theme_color: "#0a1929",
    orientation: "portrait",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
