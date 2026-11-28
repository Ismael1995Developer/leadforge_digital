/**
 * Fatos de USO do LegisPro lidos pela ponte (Feature-052.1). Só números,
 * booleanos e datas: o parser descarta qualquer outro campo, então um LegisPro
 * novo ou comprometido não consegue gravar texto livre na LeadForge.
 */

export interface LegisproFacts {
  members: number;
  /** Último login de qualquer membro (ISO); `null` = nunca entrou. */
  lastLoginAt: string | null;
  clients: number;
  processes: number;
  importsCompleted: number;
  oabConfigured: boolean;
  officeContactFilled: boolean;
  ageDays: number;
  /**
   * Feature-063: OABs com SIJ ativo e na fila (pedidas ou cadastradas). Opcionais:
   * LegisPro antigo não envia.
   */
  sijOabsActive?: number;
  sijOabsPending?: number;
}

const COUNT_KEYS = [
  "members",
  "clients",
  "processes",
  "importsCompleted",
  "ageDays",
] as const;
const BOOL_KEYS = ["oabConfigured", "officeContactFilled"] as const;
/** Feature-063: presentes só no LegisPro com o monitoramento SIJ. */
const OPTIONAL_COUNT_KEYS = ["sijOabsActive", "sijOabsPending"] as const;

function isCount(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1e9;
}

/** `null` quando o corpo não é um conjunto de fatos válido (nada é gravado). */
export function parseLegisproFacts(raw: unknown): LegisproFacts | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out: Record<string, number | boolean | string | null> = {};
  for (const k of COUNT_KEYS) {
    if (!isCount(r[k])) return null;
    out[k] = r[k] as number;
  }
  for (const k of BOOL_KEYS) {
    if (typeof r[k] !== "boolean") return null;
    out[k] = r[k] as boolean;
  }
  for (const k of OPTIONAL_COUNT_KEYS) {
    if (r[k] === undefined) continue;
    if (!isCount(r[k])) return null;
    out[k] = r[k] as number;
  }
  if (r.lastLoginAt === null) out.lastLoginAt = null;
  else if (
    typeof r.lastLoginAt === "string" &&
    !Number.isNaN(Date.parse(r.lastLoginAt))
  ) {
    out.lastLoginAt = new Date(r.lastLoginAt).toISOString();
  } else return null;
  return out as unknown as LegisproFacts;
}

/** Dias desde o último login; `null` = nunca. Regra pura, usada no risco. */
export function daysSinceLogin(
  facts: Pick<LegisproFacts, "lastLoginAt">,
  now: Date,
): number | null {
  if (!facts.lastLoginAt) return null;
  return Math.max(
    0,
    Math.floor((now.getTime() - Date.parse(facts.lastLoginAt)) / 86_400_000),
  );
}

/** Uso do período: itens que existem (cadastros), já que o LegisPro não os data. */
export function usageItems(facts: LegisproFacts): number {
  return facts.clients + facts.processes;
}
