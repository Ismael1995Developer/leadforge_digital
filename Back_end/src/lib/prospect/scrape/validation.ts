/**
 * Schemas Zod do job de scraping (Prospecção > Google Maps). Dois pontos de
 * borda validados: a criação do job (input do usuário no painel) e o lote de
 * resultados que o worker devolve (`appendScrapeResultsSchema`) — este
 * segundo NUNCA é confiado cegamente só por vir do worker: é conteúdo
 * derivado de página de terceiro (Google Maps + sites arbitrários),
 * exatamente o tipo de entrada que a borda precisa validar.
 */

import { z } from "zod";
import { isValidCnpj } from "@backend/lib/shared/documento";
import { BR_UF_CODES } from "./br-locations";

// null é aceito e tratado como ausente: o worker Python serializa campo
// ausente do dict como `null` no JSON, não omite a chave nem manda "".
const emptyToUndef = (v: unknown): unknown =>
  v === null || (typeof v === "string" && v.trim() === "") ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

// z.coerce.number() sozinho converteria `null` em 0 (Number(null) === 0) em
// vez de tratar como ausente — mesma armadilha de string vazia, só que pior
// porque produz um valor numérico válido e errado, não um erro óbvio.
const optNum = (min: number, max: number, int = false) =>
  z.preprocess(
    emptyToUndef,
    (int ? z.coerce.number().int() : z.coerce.number())
      .min(min)
      .max(max)
      .optional(),
  );

// UF inválida degrada pra "sem estado" (.catch) em vez de rejeitar a busca
// inteira — o seletor da UI nunca manda valor fora da lista, então isso só
// protege contra chamada direta da API com lixo no campo.
const optUf = z.preprocess(
  emptyToUndef,
  z.enum(BR_UF_CODES).optional().catch(undefined),
);

export const SCRAPE_CHECKED_PRESENCE_FIELDS = [
  "website",
  "instagram",
  "facebook",
  "linkedin",
  "whatsapp",
  "email",
] as const;

const scrapeEvidenceSourceSchema = z.enum([
  "GOOGLE_MAPS",
  "WEBSITE",
  "JSON_LD",
]);

// Cidade nunca aceita `<`/`>` — nem o seletor (IBGE) nem o modo manual
// deveriam produzir isso; bloqueado na borda por padrão.
const noHtml = (value: string) => !/[<>]/.test(value);

export const createScrapeJobSchema = z.object({
  /** Reusa uma ProspectSearch existente em vez de criar outra igual. */
  searchId: optStr(40),
  keyword: z.string().trim().min(2, "Informe a palavra-chave").max(120),
  city: z
    .string()
    .trim()
    .min(2, "Informe a cidade")
    .max(120)
    .refine(noHtml, "Cidade não pode conter os caracteres < ou >."),
  state: optUf,
  segment: optStr(120),
  category: optStr(120),
  maxResults: z.coerce.number().int().min(1).max(200).default(60),
  skipEmails: z.coerce.boolean().default(false),
  /** Fase B opcional: worker visita o site (já coletado) pra JSON-LD, redes
   *  sociais, WhatsApp confirmado e CNPJ. Ver `docs/architecture/prospect-ai.md`. */
  enrich: z.coerce.boolean().default(false),
  timeoutSeconds: z.coerce.number().int().min(60).max(3600).default(900),
});

export type CreateScrapeJobInput = z.infer<typeof createScrapeJobSchema>;

// CNPJ é chave de dedup (ProspectCompany.cnpj) — um valor com 14 dígitos mas
// dígito verificador errado (regex "achou algo parecido" numa página de
// terceiro) NUNCA deve virar identidade: normaliza pra dígitos e descarta
// silenciosamente (vira ausente, não erro) se o checksum não bater.
const optCnpj = z
  .preprocess(emptyToUndef, z.string().trim().max(30).optional())
  .transform((v) => {
    if (!v) return undefined;
    const digits = v.replace(/\D/g, "");
    return isValidCnpj(digits) ? digits : undefined;
  });

/** Proveniência só com chaves curtas e origens conhecidas — entrada fora
 *  disso é descartada sozinha, sem levar as demais. */
const lenientSources = z.preprocess(
  (v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).filter(
            ([key, source]) =>
              key.length <= 60 &&
              scrapeEvidenceSourceSchema.safeParse(source).success,
          ),
        )
      : v,
  z.record(z.string().max(60), scrapeEvidenceSourceSchema).optional(),
);

/**
 * Campos OPCIONAIS da empresa — conteúdo de página de terceiro (Maps, site,
 * JSON-LD). Cada um é validado sozinho antes do objeto: valor fora do
 * formato (estado por extenso, link de "compartilhar" gigante, URL longa
 * demais) é DESCARTADO e vira ausente, em vez de recusar a empresa inteira
 * com 400 — que derrubava o job todo no worker. O nome do campo descartado
 * vai em `droppedFields` (nunca o valor) para a trilha do job.
 */
const OPTIONAL_EMPRESA_FIELDS = {
  legalName: optStr(300),
  tradeName: optStr(300),
  cnpj: optCnpj,
  category: optStr(120),
  description: optStr(2000),
  mapsUrl: optStr(500),
  address: optStr(400),
  street: optStr(200),
  number: optStr(20),
  complement: optStr(200),
  neighborhood: optStr(150),
  city: optStr(120),
  state: optStr(10),
  zipCode: optStr(20),
  latitude: optNum(-90, 90),
  longitude: optNum(-180, 180),
  phone: optStr(40),
  /** Só preenchido pelo worker quando um link wa.me/api.whatsapp.com foi
   *  encontrado de verdade — nunca o telefone comum do Maps. */
  whatsapp: optStr(40),
  email: z.preprocess(
    emptyToUndef,
    z.string().trim().max(320).email().optional().catch(undefined),
  ),
  // Site com mais de 20 e-mails (escritório de advocacia, por exemplo): fica
  // com os 20 primeiros em vez de perder a empresa.
  emails: z
    .preprocess(
      (v) => (Array.isArray(v) ? v.slice(0, 20) : v),
      z.array(z.string().trim().max(320).email().catch("")).max(20).optional(),
    )
    .transform((list) => list?.filter(Boolean) ?? []),
  website: optStr(500),
  instagram: optStr(300),
  facebook: optStr(300),
  linkedin: optStr(300),
  youtube: optStr(300),
  rating: optNum(0, 5),
  reviewCount: optNum(0, Number.MAX_SAFE_INTEGER, true),
  openingHours: z.unknown().optional(),
  /** Proveniência por campo — de onde o worker tirou cada valor (ver
   *  `docs/architecture/prospect-ai.md`). Nunca confiado cegamente quanto
   *  ao NOME do campo: `appendScrapeResults` só grava a proveniência dos
   *  campos que ele mesmo reconhece e que de fato foram gravados nesta
   *  chamada — uma chave desconhecida aqui só é ignorada, não rejeita o
   *  lote inteiro. */
  sources: lenientSources,
  /** Campos efetivamente verificados, inclusive quando nenhum valor foi
   * encontrado. Sem esta evidência, ausência continua significando apenas
   * "não verificado" na importação para o Diagnóstico. */
  checked: z
    .object({
      website: scrapeEvidenceSourceSchema.optional(),
      instagram: scrapeEvidenceSourceSchema.optional(),
      facebook: scrapeEvidenceSourceSchema.optional(),
      linkedin: scrapeEvidenceSourceSchema.optional(),
      whatsapp: scrapeEvidenceSourceSchema.optional(),
      email: scrapeEvidenceSourceSchema.optional(),
    })
    .strict()
    .optional(),
};

/** Tira do objeto cada campo opcional inválido e anota o nome dele. */
function dropInvalidOptionalFields(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const empresa: Record<string, unknown> = { ...raw };
  const dropped: string[] = [];
  for (const [field, schema] of Object.entries(OPTIONAL_EMPRESA_FIELDS)) {
    if (empresa[field] === undefined) continue;
    if (!schema.safeParse(empresa[field]).success) {
      delete empresa[field];
      dropped.push(field);
    }
  }
  // Calculado aqui, sempre — nunca o que o worker mandou com esse nome.
  empresa.droppedFields = dropped;
  return empresa;
}

const scrapedEmpresaSchema = z.preprocess(
  dropInvalidOptionalFields,
  z.object({
    // Identidade: sem ela a empresa não existe — continua estrita.
    externalId: z.string().trim().min(1).max(300),
    // Nome gigante (ficha com palavra-chave enfiada) é cortado, não recusado.
    name: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().slice(0, 300) : v),
      z.string().min(1).max(300),
    ),
    ...OPTIONAL_EMPRESA_FIELDS,
    /** Campos opcionais descartados por formato inválido (só os nomes). */
    droppedFields: z.array(z.string()).optional(),
  }),
);

export const appendScrapeResultsSchema = z.object({
  empresas: z.array(scrapedEmpresaSchema).min(1).max(100),
});

export type ScrapeResultInput = z.infer<typeof scrapedEmpresaSchema>;
export type AppendScrapeResultsInput = z.infer<
  typeof appendScrapeResultsSchema
>;

export const failScrapeJobSchema = z.object({
  message: z.string().trim().min(1).max(2000),
});

export const scrapeTerminationReasonSchema = z.enum([
  "TARGET_REACHED",
  "END_OF_RESULTS",
  "TIMEOUT",
  "CANCELLED",
  "NO_RESULTS",
  "ATTEMPT_LIMIT",
]);

export const scrapeMetricsSchema = z.object({
  requested: z.number().int().min(1).max(200),
  discoveredCount: z.number().int().nonnegative(),
  processedCount: z.number().int().nonnegative(),
  validCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  duplicateCount: z.number().int().nonnegative(),
  persistedCount: z.number().int().nonnegative(),
  createdCount: z.number().int().nonnegative(),
  mergedCount: z.number().int().nonnegative(),
  terminationReason: scrapeTerminationReasonSchema,
  elapsedSeconds: z.number().nonnegative().max(86_400),
});

export type ScrapeMetrics = z.infer<typeof scrapeMetricsSchema>;

/** Importação pro CRM: as empresas marcadas na tela (`companyIds`), todas as
 *  de uma busca (`jobId`, "Importar todos") OU as de todas as buscas
 *  (`all`, "Importar todas as buscas") — nos dois últimos a lista é montada
 *  no servidor, nunca vinda da tela. Exatamente um dos três. */
export const importScrapeCompaniesSchema = z
  .object({
    companyIds: z.array(z.string().trim().min(1)).min(1).max(200).optional(),
    jobId: z.string().trim().min(1).max(40).optional(),
    all: z.literal(true).optional(),
  })
  .refine(
    (v) => (v.companyIds ? 1 : 0) + (v.jobId ? 1 : 0) + (v.all ? 1 : 0) === 1,
    { message: "Informe as empresas, a busca ou todas as buscas a importar." },
  );

/** "Excluir as com falha" — os ids vêm da tela; o critério (última execução
 *  em FALHA) é reconferido no servidor, nunca confiado. */
export const deleteFailedSearchesSchema = z.object({
  ids: z.array(z.string().trim().min(1).max(40)).min(1).max(100),
});
