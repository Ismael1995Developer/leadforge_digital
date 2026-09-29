/**
 * Landing pages demonstrativas do portfólio público.
 *
 * As empresas são fictícias: as páginas mostram a estrutura de front-end que a
 * LeadForge entrega, não um cliente atendido. Por isso ficam fora de
 * `projects.ts` — a proposta comercial (ProposalPreview) lista aquele arquivo
 * como "cases já entregues", e uma empresa inventada não pode aparecer lá.
 */
export type DemoLandingPage = {
  slug: "petshop" | "barbearia" | "clinica-estetica";
  empresa: string;
  nicho: string;
  resumo: string;
  stack: string[];
  imagem: string;
};

export const DEMO_LANDING_PAGES: readonly DemoLandingPage[] = [
  {
    slug: "petshop",
    empresa: "Vila Pet Spa",
    nicho: "Pet shop",
    resumo:
      "Landing page para pet shop com banho e tosa, serviço de busca e entrega e agendamento em destaque.",
    stack: ["Next.js", "TypeScript", "Tailwind CSS", "SEO Local"],
    imagem: "/portfolio/demo-petshop.jpg",
  },
  {
    slug: "barbearia",
    empresa: "Ferro & Navalha Barbearia",
    nicho: "Barbearia",
    resumo:
      "Landing page para barbearia com cardápio de serviços, equipe, planos de assinatura e agendamento rápido.",
    stack: ["Next.js", "TypeScript", "Tailwind CSS", "Meta Ads"],
    imagem: "/portfolio/demo-barbearia.jpg",
  },
  {
    slug: "clinica-estetica",
    empresa: "Lumina Estética",
    nicho: "Clínica de beleza",
    resumo:
      "Landing page para clínica de estética com tratamentos, etapas do atendimento e avaliação agendada.",
    stack: ["Next.js", "TypeScript", "Tailwind CSS", "Google Ads"],
    imagem: "/portfolio/demo-clinica-estetica.jpg",
  },
];

export function getDemoLandingPage(
  slug: DemoLandingPage["slug"],
): DemoLandingPage {
  const demo = DEMO_LANDING_PAGES.find((d) => d.slug === slug);
  if (!demo) throw new Error(`Demonstração desconhecida: ${slug}`);
  return demo;
}

export function demoLandingPath(slug: DemoLandingPage["slug"]): string {
  return `/portfolio/demonstracao/${slug}`;
}
