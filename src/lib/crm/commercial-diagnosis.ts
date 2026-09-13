/**
 * PR 4 — Diagnóstico comercial progressivo (`Deal.commercialDiagnosis`).
 * Tipos, validação Zod e as funções puras (merge determinístico, estado de
 * conclusão derivado, sugestão de pré-preenchimento a partir do Onboarding)
 * do novo campo. Nada aqui acessa banco — toda leitura/escrita real vive em
 * `crm/repository.ts`.
 */

import { z } from "zod";
import { OBJECTIVE_TO_AREA, PROBLEM_TO_AREA } from "./necessidades";
import type {
  OnboardingAnswers,
  OnboardingAnswerValue,
} from "../onboarding/types";

export const RESPOSTA_DIAGNOSTICO_VALUES = [
  "SIM",
  "NAO",
  "NAO_SEI",
  "NAO_SE_APLICA",
] as const;
export type RespostaDiagnostico = (typeof RESPOSTA_DIAGNOSTICO_VALUES)[number];

/** Vocabulário controlado de objetivo/dores — o mesmo já usado pela
 *  extração de necessidades do onboarding (nunca uma lista nova). */
export const OBJETIVO_PRINCIPAL_OPTIONS = Object.keys(OBJECTIVE_TO_AREA);
export const PRINCIPAIS_DORES_OPTIONS = Object.keys(PROBLEM_TO_AREA);

export interface CommercialDiagnosis {
  presencaDigital: {
    site: RespostaDiagnostico | null;
    googleBusinessProfile: RespostaDiagnostico | null;
    instagram: RespostaDiagnostico | null;
    facebook: RespostaDiagnostico | null;
  };
  aquisicao: {
    metaAds: RespostaDiagnostico | null;
    googleAds: RespostaDiagnostico | null;
    outrosCanais: string[] | null;
  };
  atendimento: {
    whatsappComercial: RespostaDiagnostico | null;
    crm: RespostaDiagnostico | null;
    automacoes: RespostaDiagnostico | null;
  };
  negocio: {
    objetivoPrincipal: string[] | null;
    principaisDores: string[] | null;
    observacoes: string | null;
  };
  /** Sempre definido pelo servidor no momento do save — nunca aceito do client. */
  updatedAt: string;
}

// ------------------------------ Validação (PATCH) ------------------------------

const respostaSchema = z.enum(RESPOSTA_DIAGNOSTICO_VALUES);

function allowlisted(options: string[], label: string) {
  return z
    .array(z.string())
    .max(options.length)
    .refine((arr) => arr.every((v) => options.includes(v)), {
      message: `Contém valor de ${label} não reconhecido.`,
    });
}

const presencaDigitalPatchSchema = z
  .object({
    site: respostaSchema.nullable(),
    googleBusinessProfile: respostaSchema.nullable(),
    instagram: respostaSchema.nullable(),
    facebook: respostaSchema.nullable(),
  })
  .partial()
  .strict();

const aquisicaoPatchSchema = z
  .object({
    metaAds: respostaSchema.nullable(),
    googleAds: respostaSchema.nullable(),
    outrosCanais: z
      .array(z.string().trim().min(1).max(60))
      .max(10, "No máximo 10 canais")
      .nullable(),
  })
  .partial()
  .strict();

const atendimentoPatchSchema = z
  .object({
    whatsappComercial: respostaSchema.nullable(),
    crm: respostaSchema.nullable(),
    automacoes: respostaSchema.nullable(),
  })
  .partial()
  .strict();

const negocioPatchSchema = z
  .object({
    objetivoPrincipal: allowlisted(
      OBJETIVO_PRINCIPAL_OPTIONS,
      "objetivo",
    ).nullable(),
    principaisDores: allowlisted(PRINCIPAIS_DORES_OPTIONS, "dor").nullable(),
    observacoes: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : v),
      z.string().trim().max(500, "Máximo 500 caracteres").nullable(),
    ),
  })
  .partial()
  .strict();

/**
 * Schema do PATCH — todos os grupos e campos opcionais (salvar incompleto é
 * o caminho normal). `.strict()` em cada nível rejeita chave desconhecida,
 * incluindo `updatedAt`: não existe como campo aceito aqui de propósito, é
 * sempre calculado no servidor em `mergeCommercialDiagnosis`.
 */
export const commercialDiagnosisPatchSchema = z
  .object({
    presencaDigital: presencaDigitalPatchSchema,
    aquisicao: aquisicaoPatchSchema,
    atendimento: atendimentoPatchSchema,
    negocio: negocioPatchSchema,
  })
  .partial()
  .strict();

export type CommercialDiagnosisPatch = z.infer<
  typeof commercialDiagnosisPatchSchema
>;

export const DIGITAL_PRESENCE_PREFILL_FIELDS = [
  "presencaDigital.site",
  "presencaDigital.instagram",
  "presencaDigital.facebook",
  "atendimento.whatsappComercial",
] as const;

export type DigitalPresencePrefillField =
  (typeof DIGITAL_PRESENCE_PREFILL_FIELDS)[number];

/** Campos que uma fonte automática pode preencher sem substituir avaliação
 * manual. `undefined` significa sem evidência; `null` não é aceito porque um
 * prefill nunca deve apagar resposta. */
export interface DigitalPresenceDiagnosisPrefill {
  site?: RespostaDiagnostico;
  instagram?: RespostaDiagnostico;
  facebook?: RespostaDiagnostico;
  whatsappComercial?: RespostaDiagnostico;
}

export interface DigitalPresencePrefillResult {
  commercialDiagnosis: CommercialDiagnosis | null;
  appliedFields: DigitalPresencePrefillField[];
}

// ------------------------------ Merge determinístico ------------------------------

/** Aplica 1 campo conhecido: chave ausente no patch = mantém; presente
 *  (mesmo `null`) = substitui. Nunca percorre chaves que não conhece. */
function pick<V>(
  patchGroup: Record<string, unknown> | undefined,
  key: string,
  current: V,
): V {
  if (!patchGroup || !(key in patchGroup)) return current;
  return patchGroup[key] as V;
}

/**
 * Mescla um PATCH parcial no diagnóstico atual campo a campo — nunca troca
 * um grupo (`presencaDigital`/`aquisicao`/...) inteiro, e nunca usa merge
 * genérico sobre objeto arbitrário (cada campo é nomeado explicitamente).
 * `updatedAt` é sempre recalculado aqui — o valor do patch (se houver, o que
 * o schema já impede) nunca seria usado de qualquer forma.
 */
export function mergeCommercialDiagnosis(
  current: CommercialDiagnosis | null,
  patch: CommercialDiagnosisPatch,
): CommercialDiagnosis {
  const c = current;
  const pd = patch.presencaDigital;
  const aq = patch.aquisicao;
  const at = patch.atendimento;
  const ng = patch.negocio;

  return {
    presencaDigital: {
      site: pick(pd, "site", c?.presencaDigital.site ?? null),
      googleBusinessProfile: pick(
        pd,
        "googleBusinessProfile",
        c?.presencaDigital.googleBusinessProfile ?? null,
      ),
      instagram: pick(pd, "instagram", c?.presencaDigital.instagram ?? null),
      facebook: pick(pd, "facebook", c?.presencaDigital.facebook ?? null),
    },
    aquisicao: {
      metaAds: pick(aq, "metaAds", c?.aquisicao.metaAds ?? null),
      googleAds: pick(aq, "googleAds", c?.aquisicao.googleAds ?? null),
      outrosCanais: pick(aq, "outrosCanais", c?.aquisicao.outrosCanais ?? null),
    },
    atendimento: {
      whatsappComercial: pick(
        at,
        "whatsappComercial",
        c?.atendimento.whatsappComercial ?? null,
      ),
      crm: pick(at, "crm", c?.atendimento.crm ?? null),
      automacoes: pick(at, "automacoes", c?.atendimento.automacoes ?? null),
    },
    negocio: {
      objetivoPrincipal: pick(
        ng,
        "objetivoPrincipal",
        c?.negocio.objetivoPrincipal ?? null,
      ),
      principaisDores: pick(
        ng,
        "principaisDores",
        c?.negocio.principaisDores ?? null,
      ),
      observacoes: pick(ng, "observacoes", c?.negocio.observacoes ?? null),
    },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Aplica presença digital automática somente onde o diagnóstico ainda não
 * tem avaliação. Qualquer valor salvo — inclusive NAO/NAO_SEI/N/A — vence o
 * dado automático. O caller deve executar esta função sob o lock do Deal.
 */
export function mergeDigitalPresencePrefill(
  current: CommercialDiagnosis | null,
  prefill: DigitalPresenceDiagnosisPrefill,
): DigitalPresencePrefillResult {
  const patch: CommercialDiagnosisPatch = {};
  const appliedFields: DigitalPresencePrefillField[] = [];

  const presencePatch: NonNullable<
    CommercialDiagnosisPatch["presencaDigital"]
  > = {};
  const atendimentoPatch: NonNullable<CommercialDiagnosisPatch["atendimento"]> =
    {};

  if (current?.presencaDigital.site == null && prefill.site != null) {
    presencePatch.site = prefill.site;
    appliedFields.push("presencaDigital.site");
  }
  if (current?.presencaDigital.instagram == null && prefill.instagram != null) {
    presencePatch.instagram = prefill.instagram;
    appliedFields.push("presencaDigital.instagram");
  }
  if (current?.presencaDigital.facebook == null && prefill.facebook != null) {
    presencePatch.facebook = prefill.facebook;
    appliedFields.push("presencaDigital.facebook");
  }
  if (
    current?.atendimento.whatsappComercial == null &&
    prefill.whatsappComercial != null
  ) {
    atendimentoPatch.whatsappComercial = prefill.whatsappComercial;
    appliedFields.push("atendimento.whatsappComercial");
  }

  if (Object.keys(presencePatch).length > 0) {
    patch.presencaDigital = presencePatch;
  }
  if (Object.keys(atendimentoPatch).length > 0) {
    patch.atendimento = atendimentoPatch;
  }
  if (appliedFields.length === 0) {
    return { commercialDiagnosis: current, appliedFields };
  }

  return {
    commercialDiagnosis: mergeCommercialDiagnosis(current, patch),
    appliedFields,
  };
}

// ------------------------------ Estado de conclusão (derivado) ------------------------------

export type DiagnosisCompletionState = "nao_iniciado" | "parcial" | "concluido";

export interface DiagnosisCompletion {
  state: DiagnosisCompletionState;
  answeredCount: number;
  totalCount: number;
}

/** Os 11 campos que definem conclusão — outrosCanais/observacoes nunca
 *  bloqueiam (são complementares, não obrigatórios). */
const REQUIRED_TOTAL = 11;

function isAnswered(v: RespostaDiagnostico | string[] | null): boolean {
  if (v == null) return false;
  return Array.isArray(v) ? v.length > 0 : true;
}

export function computeDiagnosisCompletion(
  d: CommercialDiagnosis | null,
): DiagnosisCompletion {
  if (!d) {
    return {
      state: "nao_iniciado",
      answeredCount: 0,
      totalCount: REQUIRED_TOTAL,
    };
  }
  const answeredCount = [
    d.presencaDigital.site,
    d.presencaDigital.googleBusinessProfile,
    d.presencaDigital.instagram,
    d.presencaDigital.facebook,
    d.aquisicao.metaAds,
    d.aquisicao.googleAds,
    d.atendimento.whatsappComercial,
    d.atendimento.crm,
    d.atendimento.automacoes,
    d.negocio.objetivoPrincipal,
    d.negocio.principaisDores,
  ].filter(isAnswered).length;

  const state: DiagnosisCompletionState =
    answeredCount === 0
      ? "nao_iniciado"
      : answeredCount === REQUIRED_TOTAL
        ? "concluido"
        : "parcial";

  return { state, answeredCount, totalCount: REQUIRED_TOTAL };
}

// ------------------------------ Sugestão de pré-preenchimento (Onboarding) ------------------------------

export interface DealCommercialDiagnosisView {
  commercialDiagnosis: CommercialDiagnosis | null;
  /** Só não-nulo quando há Onboarding vinculado — nunca persistido sozinho. */
  suggestedPrefill: CommercialDiagnosisSuggestion | null;
  /** Links http(s) já confirmados no Client vinculado, apenas para abrir na UI. */
  digitalPresenceLinks: Partial<
    Record<"site" | "instagram" | "facebook", string>
  >;
  completion: DiagnosisCompletion;
}

export interface CommercialDiagnosisSuggestion {
  presencaDigital: Partial<CommercialDiagnosis["presencaDigital"]>;
  aquisicao: Partial<CommercialDiagnosis["aquisicao"]>;
  atendimento: Partial<Omit<CommercialDiagnosis["atendimento"], "automacoes">>;
  negocio: Partial<
    Pick<
      CommercialDiagnosis["negocio"],
      "objetivoPrincipal" | "principaisDores"
    >
  >;
}

const RADIO_TO_RESPOSTA: Record<string, RespostaDiagnostico> = {
  Sim: "SIM",
  Não: "NAO",
  Talvez: "NAO_SEI",
};

/** Únicos itens de q38_canaisAtivos sem pergunta própria — os demais
 *  (Site/Instagram/Facebook/WhatsApp Business/Google Meu Negócio/Meta Ads/
 *  Google Ads/CRM) já viram sugestão pelas perguntas diretas abaixo.
 *  "Nenhum canal estruturado" é sinal negativo, nunca um canal em si — de
 *  propósito fora desta lista. */
const OUTROS_CANAIS_DO_CHECKBOX = ["Planilhas", "E-mail marketing"];

function toArray(v: OnboardingAnswerValue | undefined): string[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function mapRadio(
  v: OnboardingAnswerValue | undefined,
): RespostaDiagnostico | undefined {
  return typeof v === "string" ? RADIO_TO_RESPOSTA[v] : undefined;
}

/**
 * Deriva sugestões de pré-preenchimento a partir das respostas do
 * Onboarding — nunca copia `answers` bruto, só os campos allowlisted
 * (q30-q38, q17, q18), e nunca sugere um campo que já tem valor salvo em
 * `current` (o salvo sempre vence). Nunca infere NAO só porque um item não
 * apareceu no checkbox `q38_canaisAtivos` — só marca SIM quando presente.
 * Pura (não persiste nada) — a persistência só acontece no PATCH explícito.
 */
export function computeSuggestedPrefill(
  answers: OnboardingAnswers,
  current: CommercialDiagnosis | null,
): CommercialDiagnosisSuggestion {
  const suggestion: CommercialDiagnosisSuggestion = {
    presencaDigital: {},
    aquisicao: {},
    atendimento: {},
    negocio: {},
  };
  const canaisAtivos = toArray(answers.q38_canaisAtivos);

  if (current?.presencaDigital.site == null) {
    const v = mapRadio(answers.q30_possuiSite);
    if (v) suggestion.presencaDigital.site = v;
  }
  if (current?.presencaDigital.googleBusinessProfile == null) {
    const v = mapRadio(answers.q31_possuiGMB);
    if (v) suggestion.presencaDigital.googleBusinessProfile = v;
  }
  if (
    current?.presencaDigital.instagram == null &&
    canaisAtivos.includes("Instagram")
  ) {
    suggestion.presencaDigital.instagram = "SIM";
  }
  if (
    current?.presencaDigital.facebook == null &&
    canaisAtivos.includes("Facebook")
  ) {
    suggestion.presencaDigital.facebook = "SIM";
  }

  if (current?.aquisicao.metaAds == null) {
    const v = mapRadio(answers.q33_contaAnunciosMeta);
    if (v) suggestion.aquisicao.metaAds = v;
  }
  if (current?.aquisicao.googleAds == null) {
    const v = mapRadio(answers.q34_googleAds);
    if (v) suggestion.aquisicao.googleAds = v;
  }
  if (current?.aquisicao.outrosCanais == null) {
    const outros = canaisAtivos.filter((v) =>
      OUTROS_CANAIS_DO_CHECKBOX.includes(v),
    );
    if (outros.length > 0) suggestion.aquisicao.outrosCanais = outros;
  }

  if (current?.atendimento.whatsappComercial == null) {
    const v = mapRadio(answers.q32_possuiWhatsAppBusiness);
    if (v) suggestion.atendimento.whatsappComercial = v;
  }
  if (current?.atendimento.crm == null) {
    const v = mapRadio(answers.q35_usaCRM);
    if (v) suggestion.atendimento.crm = v;
  }
  // automacoes: sem pergunta equivalente no onboarding hoje — nunca sugerido.

  if (current?.negocio.objetivoPrincipal == null) {
    const arr = toArray(answers.q17_objetivoProjeto).filter((v) =>
      OBJETIVO_PRINCIPAL_OPTIONS.includes(v),
    );
    if (arr.length > 0) suggestion.negocio.objetivoPrincipal = arr;
  }
  if (current?.negocio.principaisDores == null) {
    const arr = toArray(answers.q18_maiorProblema).filter((v) =>
      PRINCIPAIS_DORES_OPTIONS.includes(v),
    );
    if (arr.length > 0) suggestion.negocio.principaisDores = arr;
  }

  return suggestion;
}
