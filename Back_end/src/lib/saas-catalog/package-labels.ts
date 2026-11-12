/**
 * Nome exibido dos planos (Feature-028.1). Um nome por plano para TODO o sistema,
 * definido pelo Master. Só o rótulo muda: a chave interna (`free`/`plus`/
 * `premium`), o snapshot das ofertas e os dados gravados não são tocados.
 * Sem nome salvo, vale o padrão de `labels.ts`.
 */
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import { SAAS_PACKAGE_LABEL } from "./labels";
import type { SaasPackageCode } from "./types";

export const PACKAGE_CODES = ["free", "plus", "premium"] as const;
export type PackageLabels = Record<SaasPackageCode, string>;

export const MIN_LABEL = 2;
export const MAX_LABEL = 30;

/** Normaliza espaços e rejeita texto vazio, longo ou com caractere de controle. */
export function cleanLabel(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Corpo do PUT: só os planos enviados; cada nome com 2–30 caracteres, sem
 * controle, e — no conjunto final — sem dois planos com o mesmo nome (ignorando
 * maiúsculas e acento), para a equipe nunca confundir um com o outro.
 */
export const packageLabelsBodySchema = z
  .object({
    free: z.string().optional(),
    plus: z.string().optional(),
    premium: z.string().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    for (const code of PACKAGE_CODES) {
      const raw = value[code];
      if (raw === undefined) continue;
      const label = cleanLabel(raw);
      if (/[\u0000-\u001f\u007f<>]/.test(raw)) {
        ctx.addIssue({
          code: "custom",
          path: [code],
          message: "O nome não pode ter caracteres especiais de controle.",
        });
      } else if (label.length < MIN_LABEL || label.length > MAX_LABEL) {
        ctx.addIssue({
          code: "custom",
          path: [code],
          message: `O nome do plano precisa ter de ${MIN_LABEL} a ${MAX_LABEL} caracteres.`,
        });
      }
    }
  });

export type PackageLabelsBody = z.infer<typeof packageLabelsBodySchema>;

const fold = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Padrão + o que foi salvo; nunca devolve nome vazio. */
export function mergeLabels(
  saved: ReadonlyArray<{ packageCode: string; label: string }>,
): PackageLabels {
  const out: PackageLabels = { ...SAAS_PACKAGE_LABEL };
  for (const row of saved) {
    if ((PACKAGE_CODES as readonly string[]).includes(row.packageCode)) {
      const label = cleanLabel(row.label);
      if (label) out[row.packageCode as SaasPackageCode] = label;
    }
  }
  return out;
}

export class PackageLabelsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageLabelsError";
  }
}

/** Aplica o patch sobre o estado atual e confere nomes repetidos no conjunto final. */
export function applyLabelsPatch(
  current: PackageLabels,
  patch: PackageLabelsBody,
): PackageLabels {
  const next: PackageLabels = { ...current };
  for (const code of PACKAGE_CODES) {
    const raw = patch[code];
    if (raw !== undefined) next[code] = cleanLabel(raw);
  }
  const seen = new Map<string, SaasPackageCode>();
  for (const code of PACKAGE_CODES) {
    const key = fold(next[code]);
    if (seen.has(key)) {
      throw new PackageLabelsError(
        `Dois planos não podem ter o mesmo nome ("${next[code]}").`,
      );
    }
    seen.set(key, code);
  }
  return next;
}

type Db = Pick<PrismaClient, "saasPackageLabel">;

export async function loadPackageLabels(db: Db): Promise<PackageLabels> {
  return mergeLabels(await db.saasPackageLabel.findMany());
}

/** Grava só o que mudou em relação ao nome atual; idempotente. */
export async function savePackageLabels(
  db: PrismaClient,
  patch: PackageLabelsBody,
  actorId: string,
): Promise<{ labels: PackageLabels; changed: SaasPackageCode[] }> {
  const current = await loadPackageLabels(db);
  const next = applyLabelsPatch(current, patch);
  const changed = PACKAGE_CODES.filter((code) => next[code] !== current[code]);
  if (changed.length > 0) {
    await db.$transaction(
      changed.map((code) =>
        db.saasPackageLabel.upsert({
          where: { packageCode: code },
          update: { label: next[code], updatedById: actorId },
          create: {
            packageCode: code,
            label: next[code],
            updatedById: actorId,
          },
        }),
      ),
    );
  }
  return { labels: next, changed: [...changed] };
}
