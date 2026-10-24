import type { Metadata } from "next";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { CrmWhatsappIaBody } from "@website/components/plataforma/CrmWhatsappIaBody";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { ServicoLocalLinks } from "@website/components/shared/ServicoLocalLinks";

const BASE_URL = "https://leadforgedigital.com.br";
const PAGE_PATH = "/crm-whatsapp-ia";

// <ProvaSocial /> (dentro de CrmWhatsappIaBody) lê os indicadores numéricos
// do banco (editáveis em Comercial > Website) — a página precisa ser
// dinâmica para não congelar esse valor no build.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  // Sem a marca no fim: o template do layout raiz já anexa "| LeadForge Digital".
  title: "LeadForge Flow: CRM com IA no WhatsApp",
  description:
    "LeadForge Flow, produto da LeadForge Digital: WhatsApp, inteligência artificial e CRM integrados. A IA responde, qualifica leads 24h e preenche o CRM sozinha. Teste 7 dias grátis.",
  keywords: [
    "CRM para WhatsApp",
    "IA no WhatsApp",
    "agente de IA WhatsApp",
    "automação de atendimento WhatsApp",
    "chatbot com IA",
    "sistema de atendimento WhatsApp",
    "CRM com inteligência artificial",
    "funil de vendas WhatsApp",
    "LeadForge",
  ],
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: "LeadForge Digital",
    url: `${BASE_URL}${PAGE_PATH}`,
    title: "LeadForge Flow: CRM com IA no WhatsApp | LeadForge Digital",
    description:
      "WhatsApp + IA + CRM em uma só plataforma. A IA atende e qualifica seus leads 24h por dia. Teste 7 dias grátis.",
    images: ["/og-image.jpg"],
  },
  twitter: {
    card: "summary_large_image",
    title: "LeadForge Flow: CRM com IA no WhatsApp | LeadForge Digital",
    description:
      "WhatsApp + IA + CRM em uma só plataforma. A IA atende e qualifica seus leads 24h por dia. Teste 7 dias grátis.",
    images: ["/og-image.jpg"],
  },
};

export default function CrmWhatsappIaPage() {
  return (
    <>
      <HeaderHome />
      <CrmWhatsappIaBody />
      {/* Fora do CrmWhatsappIaBody de propósito: o mesmo corpo serve a landing
          de anúncio (/crm-whatsapp-ia-lp), que não deve ganhar estes links.
          O último bloco do corpo já é "muted" e traz o próprio respiro de
          baixo: sem zerar o padding de cima, os dois somavam o dobro. */}
      <Section background="muted" className="pt-0 sm:pt-0 lg:pt-0">
        <Container>
          <ServicoLocalLinks servico="crm" />
        </Container>
      </Section>
      <Footer />
    </>
  );
}
