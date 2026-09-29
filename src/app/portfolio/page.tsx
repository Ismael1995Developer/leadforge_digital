import type { Metadata } from "next";
import HeaderHome from "../../components/layout/HeaderHome";
import { Footer } from "../../components/layout/Footer";
import { WhatsAppFloat } from "@/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@/components/shared/Breadcrumbs";
import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Projects } from "../../components/sections/Projects";
import { Contact } from "../../components/sections/Contact";
import { EMPRESA } from "@/lib/site";

const PAGE_PATH = "/portfolio";

export const metadata: Metadata = {
  // A marca é anexada pelo template do layout raiz — não repetir aqui.
  title: "Portfólio: Sites, Campanhas e Automações",
  description:
    "Projetos da LeadForge Digital: sites e landing pages, campanhas de tráfego pago e automações de atendimento entregues para pequenos negócios da Serra Gaúcha.",
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: PAGE_PATH,
    title: "Portfólio: Sites, Campanhas e Automações | LeadForge Digital",
    description:
      "Sites e landing pages, campanhas de tráfego pago e automações entregues pela LeadForge Digital.",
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
              Portfólio: projetos e demonstrações da LeadForge Digital
            </h1>

            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85">
              Sites institucionais, landing pages, campanhas de tráfego pago e
              automações de atendimento desenvolvidos para pequenos negócios de{" "}
              {EMPRESA.endereco.cidade} e da Serra Gaúcha. Veja abaixo trabalhos
              publicados e landing pages demonstrativas por nicho.
            </p>
          </Container>
        </Section>

        <Projects />
        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
