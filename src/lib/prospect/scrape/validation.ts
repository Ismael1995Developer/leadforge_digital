/**
 * Schemas Zod do job de scraping (Prospecção > Google Maps). Dois pontos de
 * borda validados: a criação do job (input do usuário no painel) e o lote de
 * resultados que o worker devolve (`appendScrapeResultsSchema`) — este
 * segundo NUNCA é confiado cegamente só por vir do worker: é conteúdo
 * derivado de página de terceiro (Google Maps + sites arbitrários),
 * exatamente o tipo de entrada que a borda precisa validar.
 */

import { z } from "zod";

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

export const createScrapeJobSchema = z.object({
  /** Reusa uma ProspectSearch existente em vez de criar outra igual. */
  searchId: optStr(40),
  keyword: z.string().trim().min(2, "Informe a palavra-chave").max(120),
  city: z.string().trim().min(2, "Informe a cidade").max(120),
  state: optStr(10),
  segment: optStr(120),
  category: optStr(120),
  maxResults: z.coerce.number().int().min(1).max(200).default(60),
  skipEmails: z.coerce.boolean().default(false),
  timeoutSeconds: z.coerce.number().int().min(60).max(3600).default(900),
});

export type CreateScrapeJobInput = z.infer<typeof createScrapeJobSchema>;

const scrapedEmpresaSchema = z.object({
  externalId: z.string().trim().min(1).max(300),
  name: z.string().trim().min(1).max(300),
  legalName: optStr(300),
  tradeName: optStr(300),
  cnpj: optStr(30),
  category: optStr(120),
  address: optStr(400),
  city: optStr(120),
  state: optStr(10),
  zipCode: optStr(20),
  latitude: optNum(-90, 90),
  longitude: optNum(-180, 180),
  phone: optStr(40),
  whatsapp: optStr(40),
  email: z.preprocess(
    emptyToUndef,
    z.string().trim().max(320).email().optional().catch(undefined),
  ),
  emails: z
    .array(z.string().trim().max(320).email().catch(""))
    .max(20)
    .optional()
    .transform((list) => list?.filter(Boolean) ?? []),
  website: optStr(500),
  instagram: optStr(300),
  facebook: optStr(300),
  linkedin: optStr(300),
  rating: optNum(0, 5),
  reviewCount: optNum(0, Number.MAX_SAFE_INTEGER, true),
  openingHours: z.unknown().optional(),
});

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

export const importScrapeCompaniesSchema = z.object({
  companyIds: z.array(z.string().trim().min(1)).min(1).max(200),
});
