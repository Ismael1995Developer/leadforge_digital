import type { Metadata } from "next";
import { LeadforgeFlowView } from "@website/views/LeadforgeFlowView";
import { SITE_URL, EMPRESA } from "@backend/lib/site";
import { FLOW, FLOW_SEO } from "@website/content/leadforge-flow";

/**
 * Landing do LeadForge Flow. Texto e SEO vêm de `content/leadforge-flow`.
 * Estática: não lê banco (sem preço nem pacote nesta página).
 *
 * Não canibaliza `/crm-whatsapp-ia`: aquela responde "CRM com IA no WhatsApp";
 * esta, "CRM e organização comercial". As duas se ligam por link interno.
 */
export const metadata: Metadata = {
  // Título com até 60 caracteres, sem o sufixo da marca (o layout só o anexa
  // quando cabe; aqui o nome do produto já identifica).
  title: { absolute: FLOW_SEO.title },
  description: FLOW_SEO.description,
  keywords: [...FLOW_SEO.keywords],
  alternates: { canonical: `${SITE_URL}${FLOW.path}` },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: `${SITE_URL}${FLOW.path}`,
    title: FLOW_SEO.ogTitle,
    description: FLOW_SEO.ogDescription,
    images: ["/og-image.jpg"],
  },
  twitter: {
    card: "summary_large_image",
    title: FLOW_SEO.ogTitle,
    description: FLOW_SEO.ogDescription,
    images: ["/og-image.jpg"],
  },
};

export default function LeadforgeFlowPage() {
  return <LeadforgeFlowView />;
}
