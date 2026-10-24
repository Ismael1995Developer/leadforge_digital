import type { Metadata } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import "../../../styles/globals.css";
import { baseMetadata } from "@backend/lib/seo";
import { StructuredData } from "@website/components/shared/StructuredData";
import { CookieBanner } from "@website/features/cookies/components";
import { WelcomePopup } from "@website/components/shared/WelcomePopup";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { GoogleAnalytics } from "@website/components/tracking/GoogleAnalytics";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const playfair = Playfair_Display({
  subsets: ["latin"],
  weight: ["400", "600", "700", "900"],
  variable: "--font-playfair",
  display: "swap",
});

export const metadata: Metadata = baseMetadata;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className={`${inter.variable} ${playfair.variable}`}>
      <head>
        {/* Favicon e ícones */}
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="icon" href="/faicon.png" type="image/png" sizes="32x32" />
        <link rel="apple-touch-icon" href="/faicon192.png" sizes="192x192" />
        <link rel="manifest" href="/manifest.json" />

        {/* Meta tags adicionais para SEO */}
        <meta name="theme-color" content="#000000" />
        <meta name="msapplication-TileColor" content="#000000" />
        <meta name="msapplication-TileImage" content="/faicon192.png" />
        <link rel="author" href="/humans.txt" />
        <link rel="security" href="/.well-known/security.txt" />

        {/* Google AdSense */}
        <script
          async
          src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2168289191342379"
          crossOrigin="anonymous"
        ></script>

        <StructuredData />
      </head>
      <body className="font-sans antialiased">
        {children}
        <GoogleAnalytics />
        <CookieBanner />
        <WelcomePopup />
        <WhatsAppFloat />
      </body>
    </html>
  );
}
