import type { Metadata } from "next";
import { Montserrat } from "next/font/google";
import "../styles/globals.css";

// Tipografia da marca (Doc 03): Montserrat — ExtraBold em títulos, Light em apoio.
const montserrat = Montserrat({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800"],
  variable: "--font-montserrat",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://ismaelcode.dev.br"),
  title: {
    default:
      "LeadForge Digital — Marketing, Automação e Sites para Pequenos Negócios",
    template: "%s | LeadForge Digital",
  },
  description:
    "Agência de marketing, automação e tecnologia para pequenos negócios: tráfego pago, sites, CRM, presença local e processos comerciais que geram leads e organizam o atendimento.",
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: "LeadForge Digital",
    url: "https://ismaelcode.dev.br",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" className={montserrat.variable}>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
