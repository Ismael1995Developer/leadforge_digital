/**
 * Prova social da LP /crm-whatsapp-ia.
 *
 * A plataforma (LeadForge Flow) ainda não tem depoimentos reais coletados —
 * o valor abaixo é um placeholder `{{PREENCHER: ...}}` de propósito (ver
 * regra do briefing: nunca inventar número, depoimento ou nome). Enquanto
 * isso, o componente <ProvaSocial /> cai de volta nos cases de portfólio da
 * agência (ver CASES_AGENCIA_SLUGS) para não deixar a seção vazia.
 *
 * Os 3 indicadores numéricos e os logos de clientes não vivem mais aqui —
 * são configuráveis no painel em Comercial > Website (ver
 * Back_end/src/lib/provaSocial/repository.ts e Back_end/src/lib/clientLogos/repository.ts).
 */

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
