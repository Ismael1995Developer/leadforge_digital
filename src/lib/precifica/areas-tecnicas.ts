import type { BillingType, Recurrence, ServiceNature } from "@prisma/client";

/**
 * Disponibilidade de uma periodicidade/etapa para uma área técnica.
 * Reflete a matriz do spec: Sim (recomendado), Opcional, Raro, Não recomendado.
 */
export type BillingAvailability = "sim" | "opcional" | "raro" | "nao";

/**
 * Perfil de cobrança recomendado por área técnica (matriz do spec). Dirige o
 * comportamento dinâmico do formulário de serviço: ao escolher a área, o form
 * pré-seleciona o tipo de cobrança + periodicidade e sinaliza as opções
 * recomendadas vs. não recomendadas.
 */
export interface AreaBillingProfile {
  /** Rótulo do modelo principal (coluna "Modelo principal" da matriz). */
  modelLabel: string;
  /** Pré-seleção da "Natureza do serviço" ao escolher a área. */
  suggestedNature: ServiceNature;
  /** Pré-seleção do "Tipo de cobrança" ao escolher a área. */
  suggestedBillingType: BillingType;
  /** Pré-seleção da periodicidade de faturamento (null = não recorrente). */
  suggestedRecurrence: Recurrence | null;
  /** Área normalmente tem etapa de setup/implantação. */
  hasSetup: BillingAvailability;
  /** Área comporta modelo híbrido (setup + recorrente). */
  hybrid: boolean;
  /** Disponibilidade por periodicidade de faturamento. */
  periodicity: {
    MONTHLY: BillingAvailability;
    QUARTERLY: BillingAvailability;
    SEMIANNUAL: BillingAvailability;
    YEARLY: BillingAvailability;
  };
}

export interface TechnicalAreaDef {
  id: string;
  name: string;
  description: string;
  additionalPct: number;
  factor: number;
  billing: AreaBillingProfile;
}

export const TECHNICAL_AREAS: TechnicalAreaDef[] = [
  {
    id: "design",
    name: "Design e criação visual",
    description: "Artes, criativos, identidade, banners e materiais",
    additionalPct: 0,
    factor: 1.0,
    billing: {
      modelLabel: "Avulso ou recorrente",
      suggestedNature: "AVULSO",
      suggestedBillingType: "PROJECT",
      suggestedRecurrence: null,
      hasSetup: "sim",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "opcional",
        SEMIANNUAL: "raro",
        YEARLY: "raro",
      },
    },
  },
  {
    id: "conteudo",
    name: "Conteúdo e social media",
    description: "Planejamento, textos, publicações e gestão de redes",
    additionalPct: 0.05,
    factor: 1.05,
    billing: {
      modelLabel: "Recorrente",
      suggestedNature: "RECORRENTE",
      suggestedBillingType: "MONTHLY",
      suggestedRecurrence: "MONTHLY",
      hasSetup: "opcional",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "nao",
        SEMIANNUAL: "nao",
        YEARLY: "nao",
      },
    },
  },
  {
    id: "suporte",
    name: "Suporte e manutenção",
    description: "Correções, atualizações, acompanhamento e atendimento",
    additionalPct: 0.1,
    factor: 1.1,
    billing: {
      modelLabel: "Recorrente",
      suggestedNature: "RECORRENTE",
      suggestedBillingType: "MONTHLY",
      suggestedRecurrence: "MONTHLY",
      hasSetup: "opcional",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "sim",
        SEMIANNUAL: "sim",
        YEARLY: "sim",
      },
    },
  },
  {
    id: "estrategia",
    name: "Estratégia e consultoria",
    description: "Diagnóstico, planejamento, reuniões e gestão do projeto",
    additionalPct: 0.15,
    factor: 1.15,
    billing: {
      modelLabel: "Avulso ou recorrente",
      suggestedNature: "AVULSO",
      suggestedBillingType: "PROJECT",
      suggestedRecurrence: null,
      hasSetup: "sim",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "sim",
        SEMIANNUAL: "opcional",
        YEARLY: "opcional",
      },
    },
  },
  {
    id: "trafego",
    name: "Tráfego pago e análise",
    description: "Meta Ads, Google Ads, pixels, métricas e relatórios",
    additionalPct: 0.2,
    factor: 1.2,
    billing: {
      modelLabel: "Híbrido",
      suggestedNature: "HIBRIDO",
      suggestedBillingType: "SETUP_MONTHLY",
      suggestedRecurrence: "MONTHLY",
      hasSetup: "sim",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "nao",
        SEMIANNUAL: "nao",
        YEARLY: "nao",
      },
    },
  },
  {
    id: "web",
    name: "Sites, web design e SEO",
    description: "Landing pages, WordPress, lojas, páginas e SEO técnico",
    additionalPct: 0.25,
    factor: 1.25,
    billing: {
      modelLabel: "Híbrido",
      suggestedNature: "HIBRIDO",
      suggestedBillingType: "SETUP_MONTHLY",
      suggestedRecurrence: "MONTHLY",
      hasSetup: "sim",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "sim",
        SEMIANNUAL: "sim",
        YEARLY: "sim",
      },
    },
  },
  {
    id: "automacao",
    name: "Automação, CRM e integrações",
    description: "n8n, Power Automate, WhatsApp, APIs e fluxos",
    additionalPct: 0.4,
    factor: 1.4,
    billing: {
      modelLabel: "Híbrido",
      suggestedNature: "HIBRIDO",
      suggestedBillingType: "SETUP_MONTHLY",
      suggestedRecurrence: "MONTHLY",
      hasSetup: "sim",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "sim",
        SEMIANNUAL: "sim",
        YEARLY: "sim",
      },
    },
  },
  {
    id: "infra",
    name: "Infraestrutura e DevOps",
    description: "VPS, servidores, deploy, backups, DNS e monitoramento",
    additionalPct: 0.45,
    factor: 1.45,
    billing: {
      modelLabel: "Híbrido",
      suggestedNature: "HIBRIDO",
      suggestedBillingType: "SETUP_MONTHLY",
      suggestedRecurrence: "MONTHLY",
      hasSetup: "sim",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "sim",
        SEMIANNUAL: "sim",
        YEARLY: "sim",
      },
    },
  },
  {
    id: "dev",
    name: "Desenvolvimento de sistemas",
    description: "Front-end, back-end, banco de dados, módulos e APIs",
    additionalPct: 0.5,
    factor: 1.5,
    billing: {
      modelLabel: "Projeto ou híbrido",
      suggestedNature: "AVULSO",
      suggestedBillingType: "PROJECT",
      suggestedRecurrence: null,
      hasSetup: "sim",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "sim",
        SEMIANNUAL: "opcional",
        YEARLY: "opcional",
      },
    },
  },
  {
    id: "seguranca",
    name: "Segurança cibernética",
    description: "Auditoria, firewall, proteção, recuperação e incidentes",
    additionalPct: 0.6,
    factor: 1.6,
    billing: {
      modelLabel: "Avulso, recorrente ou híbrido",
      suggestedNature: "AVULSO",
      suggestedBillingType: "PROJECT",
      suggestedRecurrence: null,
      hasSetup: "sim",
      hybrid: true,
      periodicity: {
        MONTHLY: "sim",
        QUARTERLY: "sim",
        SEMIANNUAL: "sim",
        YEARLY: "sim",
      },
    },
  },
];

export const PIX_DISCOUNT_PCT = 0.05;

export function getTechnicalArea(id: string): TechnicalAreaDef | undefined {
  return TECHNICAL_AREAS.find((a) => a.id === id);
}
