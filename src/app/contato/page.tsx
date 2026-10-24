import type { Metadata } from "next";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Contact } from "@website/components/sections/Contact";
import { EMPRESA } from "@backend/lib/site";

const PAGE_PATH = "/contato";

const DESCRICAO =
  "Fale com a LeadForge Digital pelo formulário, WhatsApp ou e-mail e peça um orçamento de site, tráfego pago ou CRM com IA no WhatsApp. Base em Caxias do Sul (RS), atendimento a distância.";

/**
 * Contato é página própria: o menu e o rodapé apontavam para `/#contato`,
 * uma âncora na home. O formulário é o mesmo da seção de contato.
 */
export const metadata: Metadata = {
  // A marca é anexada pelo template do layout raiz — não repetir aqui.
  title: "Contato e orçamento",
  description: DESCRICAO,
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: PAGE_PATH,
    title: "Contato e orçamento | LeadForge Digital",
    description: DESCRICAO,
    images: ["/og-image.jpg"],
  },
};

export default function ContatoPage() {
  return (
    <>
      <HeaderHome />
      <main>
        <Section background="navy" className="pt-28">
          <Container className="space-y-5">
            <Breadcrumbs
              className="text-navy-100/80"
              trilha={[
                { nome: "Início", path: "/" },
                { nome: "Contato", path: PAGE_PATH },
              ]}
            />

            <h1 className="max-w-4xl text-3xl font-extrabold leading-tight text-white sm:text-4xl lg:text-5xl">
              Fale com a LeadForge Digital
            </h1>

            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85">
              Conte o que você precisa — site, anúncios, WhatsApp com IA ou um
              diagnóstico do que já existe. A base é em{" "}
              {EMPRESA.endereco.cidade} e todo o atendimento é a distância, pelo
              WhatsApp e por videochamada.
            </p>
          </Container>
        </Section>

        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
