export interface ServicePackage {
  id: string;
  name: string;
  idealFor: string;
  summary: string;
  priceHint?: string;
}

export const servicePackages: ServicePackage[] = [
  {
    id: "landing-page-essencial",
    name: "Landing Page Essencial",
    idealFor: "profissionais autônomos e pequenos serviços locais",
    summary: "Uma página focada em conversão com SEO local básico.",
    priceHint: "a partir de R$ 1.200,00",
  },
  {
    id: "site-wordpress-profissional",
    name: "Site WordPress Profissional",
    idealFor: "escritórios, clínicas e pequenas empresas",
    summary: "Site institucional completo com painel de edição.",
  },
  {
    id: "site-react-next-profissional",
    name: "Site React/Next.js Profissional",
    idealFor: "projetos que exigem performance máxima e SEO técnico.",
    summary: "Front-end moderno com foco em velocidade e escala.",
  },
  {
    id: "projeto-personalizado",
    name: "Projeto Personalizado",
    idealFor: "casos específicos que exigem arquitetura sob medida.",
    summary: "Escopo definido sob consulta, com foco no seu cenário.",
  },
];
