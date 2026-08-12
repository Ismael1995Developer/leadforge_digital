/**
 * Prova social da LP /crm-whatsapp-ia.
 *
 * A plataforma (LeadForge Flow) ainda não tem indicadores, depoimentos nem
 * logos de clientes reais coletados — os valores abaixo são placeholders
 * `{{PREENCHER: ...}}` de propósito (ver regra do briefing: nunca inventar
 * número, depoimento ou nome). Substituir cada um antes de publicar a seção
 * como está; enquanto isso, o componente <ProvaSocial /> cai de volta nos
 * cases de portfólio da agência (ver CASES_AGENCIA_SLUGS) para não deixar a
 * seção vazia.
 */

export interface IndicadorProvaSocial {
  valor: string;
  label: string;
}

export const INDICADORES_PROVA_SOCIAL: IndicadorProvaSocial[] = [
  {
    valor: "{{PREENCHER: número de negócios atendidos}}",
    label: "negócios atendidos",
  },
  {
    valor: "{{PREENCHER: leads processados pela IA}}",
    label: "leads processados pela IA",
  },
  {
    valor: "{{PREENCHER: tempo médio de resposta da IA}}",
    label: "tempo médio de resposta",
  },
];

export interface DepoimentoFlow {
  nome: string;
  cargo: string;
  empresa: string;
  foto?: string;
  texto: string;
}

/**
 * Depoimentos de clientes da própria plataforma Flow. Vazio até existirem
 * depoimentos reais — nunca preencher com texto fictício.
 */
export const DEPOIMENTOS_FLOW: DepoimentoFlow[] = [];

export interface LogoCliente {
  nome: string;
  logoUrl: string;
}

/** Logos de clientes da plataforma Flow para a faixa de credibilidade. */
export const LOGOS_CLIENTES_FLOW: LogoCliente[] = [];

/**
 * Cases da agência (não da plataforma Flow) reaproveitados como prova de
 * credibilidade enquanto não há depoimentos da Flow — ver rótulo honesto
 * "Projetos entregues pela LeadForge Digital" em <ProvaSocial />.
 */
export const CASES_AGENCIA_SLUGS = [
  "ultratech-sistemas",
  "karine-paulino-advocacia",
  "emagreca-comigo",
] as const;
