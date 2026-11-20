import {BrandProvider} from "@/components/brand";
import type { Metadata, Viewport } from "next";
import "@daypicker/react/style.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nail Studio · Sua agenda, com leveza",
  description: "Sua agenda e o cuidado com seu studio, em um só lugar.",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Nail Studio" },
  icons: { apple: "/icons/icon-180.png?v=ld1" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#faf8f5" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body><BrandProvider>{children}</BrandProvider></body></html>;
}
