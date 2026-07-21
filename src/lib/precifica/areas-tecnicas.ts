export interface TechnicalAreaDef {
  id: string;
  name: string;
  description: string;
  additionalPct: number;
  factor: number;
}

export const TECHNICAL_AREAS: TechnicalAreaDef[] = [
  {
    id: "design",
    name: "Design e criação visual",
    description: "Artes, criativos, identidade, banners e materiais",
    additionalPct: 0,
    factor: 1.0,
  },
  {
    id: "conteudo",
    name: "Conteúdo e social media",
    description: "Planejamento, textos, publicações e gestão de redes",
    additionalPct: 0.05,
    factor: 1.05,
  },
  {
    id: "suporte",
    name: "Suporte e manutenção",
    description: "Correções, atualizações, acompanhamento e atendimento",
    additionalPct: 0.1,
    factor: 1.1,
  },
  {
    id: "estrategia",
    name: "Estratégia e consultoria",
    description: "Diagnóstico, planejamento, reuniões e gestão do projeto",
    additionalPct: 0.15,
    factor: 1.15,
  },
  {
    id: "trafego",
    name: "Tráfego pago e análise",
    description: "Meta Ads, Google Ads, pixels, métricas e relatórios",
    additionalPct: 0.2,
    factor: 1.2,
  },
  {
    id: "web",
    name: "Sites, web design e SEO",
    description: "Landing pages, WordPress, lojas, páginas e SEO técnico",
    additionalPct: 0.25,
    factor: 1.25,
  },
  {
    id: "automacao",
    name: "Automação, CRM e integrações",
    description: "n8n, Power Automate, WhatsApp, APIs e fluxos",
    additionalPct: 0.4,
    factor: 1.4,
  },
  {
    id: "infra",
    name: "Infraestrutura e DevOps",
    description: "VPS, servidores, deploy, backups, DNS e monitoramento",
    additionalPct: 0.45,
    factor: 1.45,
  },
  {
    id: "dev",
    name: "Desenvolvimento de sistemas",
    description: "Front-end, back-end, banco de dados, módulos e APIs",
    additionalPct: 0.5,
    factor: 1.5,
  },
  {
    id: "seguranca",
    name: "Segurança cibernética",
    description: "Auditoria, firewall, proteção, recuperação e incidentes",
    additionalPct: 0.6,
    factor: 1.6,
  },
];

export const PIX_DISCOUNT_PCT = 0.05;

export function getTechnicalArea(id: string): TechnicalAreaDef | undefined {
  return TECHNICAL_AREAS.find((a) => a.id === id);
}
