export type CityRegion = "serra-gaucha" | "grande-porto-alegre";

export interface City {
  slug: string;
  name: string;
  region: CityRegion;
  headline: string;
  description: string;
  commonNiches: string[];
}

export const cities: City[] = [
  {
    slug: "caxias-do-sul",
    name: "Caxias do Sul",
    region: "serra-gaucha",
    headline:
      "Criação de sites em Caxias do Sul para advogados, eletricistas e pequenos negócios",
    description:
      "Atuação focada em negócios locais da Serra Gaúcha com SEO regional e páginas de alta conversão.",
    commonNiches: ["advogados", "eletricistas", "pequenos-negocios"],
  },
  {
    slug: "bento-goncalves",
    name: "Bento Gonçalves",
    region: "serra-gaucha",
    headline: "Sites profissionais para negócios em Bento Gonçalves",
    description:
      "Estratégia digital para empresas e profissionais da região, com foco em visibilidade local.",
    commonNiches: ["pequenos-negocios", "servicos-locais"],
  },
  {
    slug: "porto-alegre",
    name: "Porto Alegre",
    region: "grande-porto-alegre",
    headline:
      "Criação de sites em Porto Alegre com foco em performance e SEO técnico",
    description:
      "Projetos em WordPress e React/Next.js para profissionais e empresas da capital.",
    commonNiches: ["advogados", "pequenos-negocios"],
  },
];
