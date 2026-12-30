import type { MetadataRoute } from "next";

/** Makes the app installable. The colors match the icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "remote-surf",
    short_name: "remote-surf",
    description: "Plans surf sessions in your calendar when the forecast fits.",
    start_url: "/",
    display: "standalone",
    background_color: "#0a1929",
    theme_color: "#0a1929",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
