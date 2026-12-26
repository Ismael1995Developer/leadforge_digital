/**
 * Dados do parceiro e situação exibida do convênio (Feature-079). PURO: painel
 * e servidor usam o mesmo esquema e os mesmos rótulos.
 *
 * Nada daqui chega ao cliente: contato, CNPJ e observações são só do Master.
 */

import { z } from "zod";

import { isValidCnpj } from "../shared/documento";

export const AGREEMENT_CATEGORIES = [
  "institutional",
  "young_lawyers",
  "educational",
  "commercial",
  "association",
  "other",
] as const;
export type AgreementCategory = (typeof AGREEMENT_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<AgreementCategory, string> = {
  institutional: "Institucional",
  young_lawyers: "Jovem Advocacia",
  educational: "Educacional / Academy",
  commercial: "Comercial",
  association: "Associação profissional",
  other: "Outros",
};

export const AGREEMENT_COVERAGES = ["municipal", "state", "national"] as const;
export type AgreementCoverage = (typeof AGREEMENT_COVERAGES)[number];
export const COVERAGE_LABEL: Record<AgreementCoverage, string> = {
  municipal: "Municipal",
  state: "Estadual",
  national: "Nacional",
};

/** Situações gravadas. */
export const AGREEMENT_STATUSES = [
  "NEGOTIATION",
  "ACTIVE",
  "PAUSED",
  "ENDED",
] as const;
export type AgreementStatus = (typeof AGREEMENT_STATUSES)[number];

/** `EXPIRED` é calculado: ativo ou suspenso com o vencimento no passado. */
export const DISPLAY_STATUSES = [...AGREEMENT_STATUSES, "EXPIRED"] as const;
export type AgreementDisplayStatus = (typeof DISPLAY_STATUSES)[number];
export const STATUS_LABEL: Record<AgreementDisplayStatus, string> = {
  NEGOTIATION: "Em negociação",
  ACTIVE: "Ativo",
  PAUSED: "Suspenso",
  ENDED: "Encerrado",
  EXPIRED: "Expirado",
};

/** Vencer não corta o desconto de quem aderiu: só para de aceitar gente nova. */
export function displayStatus(
  row: { status: string; validUntil: Date | null },
  now: Date,
): AgreementDisplayStatus {
  if (
    (row.status === "ACTIVE" || row.status === "PAUSED") &&
    row.validUntil &&
    row.validUntil <= now
  ) {
    return "EXPIRED";
  }
  return row.status as AgreementStatus;
}

/** Motivo de não poder mudar a situação; `null` = pode. */
export function statusChangeRefusal(
  from: AgreementStatus,
  to: AgreementStatus,
): string | null {
  if (from === to) return null;
  if (from === "ENDED") return "Convênio encerrado não pode ser alterado.";
  if (to === "NEGOTIATION") {
    return "Um convênio já ativado não volta para negociação.";
  }
  if (from === "NEGOTIATION" && to === "PAUSED") {
    return "Ative o convênio antes de suspender.";
  }
  return null;
}

const blankToNull = (v: unknown) =>
  typeof v === "string" && v.trim() === "" ? null : v;
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToNull, schema.nullable());
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !/[\u0000-\u001F]/.test(v), { message: "texto inválido" });

/** Só http(s): o endereço vira link no painel. */
const website = line(200).refine(
  (v) => {
    try {
      return ["http:", "https:"].includes(new URL(v).protocol);
    } catch {
      return false;
    }
  },
  { message: "Informe o site completo, começando com https://." },
);

export const agreementProfileSchema = z
  .object({
    category: optional(z.enum(AGREEMENT_CATEGORIES)),
    coverage: optional(z.enum(AGREEMENT_COVERAGES)),
    cnpj: optional(
      z
        .string()
        .max(20)
        .refine(isValidCnpj, { message: "CNPJ inválido." })
        .transform((v) => v.replace(/\D/g, "")),
    ),
    contactName: optional(line(120)),
    contactEmail: optional(
      line(160).refine((v) => z.string().email().safeParse(v).success, {
        message: "E-mail do contato inválido.",
      }),
    ),
    contactPhone: optional(line(30)),
    website: optional(website),
    internalNotes: optional(
      z
        .string()
        .trim()
        .max(2000)
        .refine((v) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(v), {
          message: "texto inválido",
        }),
    ),
  })
  .partial()
  .strict();

export type AgreementProfileInput = z.infer<typeof agreementProfileSchema>;
export interface AgreementProfile {
  category: AgreementCategory | null;
  coverage: AgreementCoverage | null;
  cnpj: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  website: string | null;
  internalNotes: string | null;
}
export const PROFILE_FIELDS = [
  "category",
  "coverage",
  "cnpj",
  "contactName",
  "contactEmail",
  "contactPhone",
  "website",
  "internalNotes",
] as const satisfies readonly (keyof AgreementProfile)[];

/** Nome do campo para o histórico: o valor nunca vai para a trilha. */
export const FIELD_LABEL: Record<string, string> = {
  category: "categoria",
  coverage: "abrangência",
  cnpj: "CNPJ",
  contactName: "responsável",
  contactEmail: "e-mail do contato",
  contactPhone: "telefone do contato",
  website: "site",
  internalNotes: "observações",
  partnerName: "nome da instituição",
  rules: "benefícios e exigências",
  approvalMode: "forma de aprovação",
  validFrom: "início",
  validUntil: "vencimento",
  usageLimit: "limite de adesões",
  status: "situação",
  logo: "logotipo",
  document: "termo do convênio",
};
