/**
 * Tipos do LeadForge Prospect AI.
 *
 * A camada de domínio não conhece Prisma nem provedores externos: conectores
 * traduzem o formato de cada origem para `EmpresaColetada`, e o motor de score
 * trabalha sobre `EmpresaAvaliavel`. Trocar de provedor ou de banco não deve
 * alterar nada daqui.
 */

/** Operadores aceitos pelas regras de score. */
export const OPERADORES = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "exists",
  "missing",
  "contains",
] as const;

export type Operador = (typeof OPERADORES)[number];

/** Operadores que não usam o campo `value`. */
export const OPERADORES_SEM_VALOR: readonly Operador[] = ["exists", "missing"];

/** Empresa como um conector a entrega, antes de virar registro no banco. */
export interface EmpresaColetada {
  /** Identificador na origem — base da deduplicação por conector. */
  externalId: string;
  name: string;
  legalName?: string | null;
  tradeName?: string | null;
  cnpj?: string | null;
  category?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  /** E-mails adicionais, além do principal em `email`. */
  emails?: string[] | null;
  website?: string | null;
  instagram?: string | null;
  facebook?: string | null;
  linkedin?: string | null;
  rating?: number | null;
  reviewCount?: number | null;
  openingHours?: unknown;
}

/** Filtros de uma busca, comuns a todos os conectores. */
export interface FiltroBusca {
  keyword?: string | null;
  segment?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  radiusKm?: number | null;
  category?: string | null;
  minRating?: number | null;
  minReviewCount?: number | null;
  /** Teto de resultados desejado; o conector pode devolver menos. */
  limite?: number;
}

export interface ResultadoBusca {
  empresas: EmpresaColetada[];
  /** Token de paginação da origem, quando houver mais páginas. */
  proximaPagina?: string | null;
  /** Quantas chamadas externas a busca consumiu — usado para custo e log. */
  chamadas: number;
}

/**
 * Contrato que todo conector de coleta implementa. Adicionar um provedor é
 * criar uma classe que satisfaça esta interface e registrá-la — nenhum código
 * existente precisa mudar.
 */
export interface ConectorEmpresas {
  /** Identificador estável, igual ao valor de ProspectSource. */
  readonly id: string;
  readonly nome: string;
  /** false quando faltam credenciais — a UI usa isso para orientar o usuário. */
  estaConfigurado(): boolean;
  buscar(filtro: FiltroBusca, pagina?: string | null): Promise<ResultadoBusca>;
}

/** Resultado do enriquecimento, no formato do domínio. */
export interface Enriquecimento {
  auditedUrl: string | null;
  reachable: boolean;
  responseMs: number | null;
  hasSsl: boolean;
  hasViewport: boolean;
  hasTitle: boolean;
  hasDescription: boolean;
  hasOpenGraph: boolean;
  hasSitemap: boolean;
  hasRobots: boolean;
  hasAnalytics: boolean;
  hasTagManager: boolean;
  hasMetaPixel: boolean;
  hasContactForm: boolean;
  hasWhatsappLink: boolean;
  hasChat: boolean;
  siteScore: number | null;
  technologies: string[];
}

/**
 * O que o motor de score enxerga. Deliberadamente menor que o registro do
 * banco: só o que pode ser avaliado por uma regra.
 */
export interface EmpresaAvaliavel {
  name?: string | null;
  cnpj?: string | null;
  category?: string | null;
  segment?: string | null;
  city?: string | null;
  state?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  website?: string | null;
  instagram?: string | null;
  facebook?: string | null;
  linkedin?: string | null;
  rating?: number | null;
  reviewCount?: number | null;
  enrichment?: Partial<Enriquecimento> | null;
}

/** Regra de score, no formato do domínio (espelha ProspectScoreRule). */
export interface RegraScore {
  id: string;
  label: string;
  field: string;
  operator: Operador;
  value?: string | null;
  points: number;
}

/** Uma regra que disparou, com o quanto contribuiu. */
export interface RegraAplicada {
  ruleId: string;
  label: string;
  points: number;
}

export interface ResultadoScore {
  /** Sempre entre 0 e 100, após limitar os extremos. */
  score: number;
  /** Soma bruta antes de limitar — útil para diagnosticar regras exageradas. */
  bruto: number;
  aplicadas: RegraAplicada[];
}
