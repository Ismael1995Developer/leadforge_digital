/**
 * Atribuição de aquisição (PR 4E.2) — funções PURAS.
 *
 * UTM chega do navegador (não confiável): é sanitizado antes de ir para as
 * colunas do Deal e renderizado no painel (nunca HTML). A ORIGEM normalizada
 * (`AcquisitionOrigin`) é derivada no servidor e gravada em
 * `Deal.metadata.attribution` — `Deal.source` continua sendo o rótulo humano
 * legado ("Site (Pacotes digitais)"), que a UI exibe e filtra por igualdade
 * exata; mudar esse texto quebraria filtros e histórico.
 */

export const ACQUISITION_ORIGINS = [
  "META_ADS",
  "META_ORGANIC",
  "GOOGLE_ADS",
  "GOOGLE_ORGANIC",
  "WHATSAPP",
  "INDICACAO",
  "PROSPECCAO",
  "MANUAL",
  "SITE",
] as const;

export type AcquisitionOrigin = (typeof ACQUISITION_ORIGINS)[number];

export const UTM_MAX_LENGTH = 120;

/**
 * Mantém só letras, números, espaço e `_ . : / @ + - %`; remove o resto
 * (`< > " ' \` & ; ( )` e controles), corta em 120 e devolve `undefined` se
 * nada sobrar. Não tenta "escapar": o valor guardado já é inofensivo.
 */
export function sanitizeUtmValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} _.:/@+\-%]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, UTM_MAX_LENGTH)
    .trim();
  return cleaned === "" ? undefined : cleaned;
}

export interface UtmInput {
  utmSource?: unknown;
  utmMedium?: unknown;
  utmCampaign?: unknown;
  utmContent?: unknown;
  utmTerm?: unknown;
}

export interface SanitizedUtm {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
}

export function sanitizeUtm(input: UtmInput): SanitizedUtm {
  return {
    utmSource: sanitizeUtmValue(input.utmSource),
    utmMedium: sanitizeUtmValue(input.utmMedium),
    utmCampaign: sanitizeUtmValue(input.utmCampaign),
    utmContent: sanitizeUtmValue(input.utmContent),
    utmTerm: sanitizeUtmValue(input.utmTerm),
  };
}

const PAID_MEDIUMS = new Set([
  "cpc",
  "ppc",
  "cpm",
  "paid",
  "paidsocial",
  "paid_social",
  "paid-social",
  "ads",
  "ad",
  "display",
  "sponsored",
]);

const META_SOURCES = new Set([
  "facebook",
  "fb",
  "instagram",
  "ig",
  "meta",
  "facebook_ads",
  "instagram_ads",
  "fb_ads",
]);

function lower(value: string | undefined): string {
  return (value ?? "").toLowerCase();
}

/**
 * Origem normalizada a partir do UTM já sanitizado. `hint` é a origem que o
 * servidor já conhece (ex.: `PROSPECCAO` na conversão) e vale quando não há
 * UTM. Sem sinal nenhum → `SITE` (acesso direto/orgânico ao site).
 */
export function normalizeAcquisitionOrigin(
  utm: SanitizedUtm,
  hint?: AcquisitionOrigin,
): AcquisitionOrigin {
  const source = lower(utm.utmSource);
  const medium = lower(utm.utmMedium);
  const paid =
    PAID_MEDIUMS.has(medium) ||
    medium.includes("cpc") ||
    medium.includes("paid");

  if (META_SOURCES.has(source) || source.includes("facebook")) {
    return paid || Boolean(utm.utmCampaign) ? "META_ADS" : "META_ORGANIC";
  }
  if (source === "google" || source.startsWith("google")) {
    return paid || source.includes("ads") ? "GOOGLE_ADS" : "GOOGLE_ORGANIC";
  }
  if (source.includes("whatsapp") || source === "wa" || source === "zap") {
    return "WHATSAPP";
  }
  if (
    source.startsWith("indica") ||
    source === "referral" ||
    medium === "referral" ||
    medium.startsWith("indica")
  ) {
    return "INDICACAO";
  }
  return hint ?? "SITE";
}

export interface AcquisitionAttribution {
  origin: AcquisitionOrigin;
  utm: SanitizedUtm;
}

export function buildAcquisitionAttribution(
  input: UtmInput,
  hint?: AcquisitionOrigin,
): AcquisitionAttribution {
  const utm = sanitizeUtm(input);
  return { origin: normalizeAcquisitionOrigin(utm, hint), utm };
}
