import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return { id: "/", name: "Nail Studio · Letícia Dalla", short_name: "Nail Studio", description: "Sua agenda, com leveza.", start_url: "/", scope: "/", display: "standalone", background_color: "#faf8f5", theme_color: "#faf8f5", icons: [{ src: "/icons/icon-192.png?v=ld1", sizes: "192x192", type: "image/png" }, { src: "/icons/icon-512.png?v=ld1", sizes: "512x512", type: "image/png", purpose: "any" }] };
}
