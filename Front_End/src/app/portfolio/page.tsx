import type { Metadata } from "next";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Projects } from "@website/components/sections/Projects";
import { Contact } from "@website/components/sections/Contact";
import { EMPRESA } from "@backend/lib/site";

const PAGE_PATH = "/portfolio";

export const metadata: Metadata = {
  // A marca é anexada pelo template do layout raiz — não repetir aqui.
  title: "Portfólio e demonstrações",
  description:
    "Conheça trabalhos publicados e landing pages demonstrativas da LeadForge Digital. As demonstrações representam empresas fictícias.",
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: PAGE_PATH,
    title: "Portfólio e demonstrações | LeadForge Digital",
    description:
      "Conheça trabalhos publicados e landing pages demonstrativas. As demonstrações representam empresas fictícias.",
    images: ["/og-image.jpg"],
  },
};

export default function PortfolioPage() {
  return (
    <>
      <HeaderHome />
      <main>
        {/* A página abria direto na section de projetos, cujo título é um H2:
            ficava sem H1, sem trilha e sem texto introdutório. */}
        <Section background="navy" className="pt-28">
          <Container className="space-y-5">
            <Breadcrumbs
              className="text-navy-100/80"
              trilha={[
                { nome: "Início", path: "/" },
                { nome: "Portfólio", path: PAGE_PATH },
              ]}
            />

            <h1 className="max-w-4xl text-3xl font-extrabold leading-tight text-white sm:text-4xl lg:text-5xl">
              Portfólio e demonstrações
            </h1>

            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85">
              Sites institucionais, landing pages e automações de atendimento
              para pequenos negócios de {EMPRESA.endereco.cidade} e da Serra
              Gaúcha.
            </p>
          </Container>
        </Section>

        <Projects title="Sites publicados e landing pages demonstrativas" />
        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
