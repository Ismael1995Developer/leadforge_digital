/**
 * Feature-074.6 — funil do teste grátis do LegisPro, só contagens.
 *
 * Etapas, todas lidas do que o servidor já grava (nada novo é coletado):
 *
 * 1. `signup_submitted`: rascunho com intenção de teste;
 * 2. `email_confirmed`: e-mail confirmado pelo código;
 * 3. `trial_granted`: concessão do teste (`SaasPromotionGrant`);
 * 4. `office_ready`: escritório disponível no LegisPro (marco da ponte).
 *
 * Uma pessoa conta uma vez por etapa (o rascunho é único por pessoa e a
 * organização é a dela). Contas internas (`role = "admin"`, que inclui o
 * Master) ficam de fora. Nenhuma linha leva e-mail, senha, idade, OAB, nome,
 * número de processo ou conteúdo jurídico: só números.
 *
 * O clique em "Testar grátis" (landing, com aceite) e o StartTrial ficam no
 * pixel; a entrada no painel e a primeira publicação são medidas no LegisPro.
 *
 * Feature-076.7: a mesma contagem por ORIGEM do cadastro (`password`,
 * `google`, `microsoft`; `unknown` para rascunho anterior à 076.7), lida do
 * `signupVia` do rascunho. Só o nome do método, nunca dado do provedor.
 */

import type { PrismaClient } from "@prisma/client";
import { OFFICE_READY_EVENT } from "./trial-office";
import { provisionIdempotencyKey } from "./key";

export const TRIAL_FUNNEL_STEPS = [
  "signup_submitted",
  "email_confirmed",
  "trial_granted",
  "office_ready",
] as const;
export type TrialFunnelStep = (typeof TRIAL_FUNNEL_STEPS)[number];

export const TRIAL_FUNNEL_ORIGINS = [
  "password",
  "google",
  "microsoft",
  "unknown",
] as const;
export type TrialFunnelOrigin = (typeof TRIAL_FUNNEL_ORIGINS)[number];

export interface TrialFunnelPerson {
  internal: boolean;
  /** Feature-076.7: como a conta foi criada. Ausente conta como `unknown`. */
  origin?: TrialFunnelOrigin;
  emailConfirmed: boolean;
  granted: boolean;
  officeReady: boolean;
}

/** Contagem por etapa. Puro. Etapa posterior sem a anterior não conta. */
export function trialFunnelCounts(
  people: readonly TrialFunnelPerson[],
): Record<TrialFunnelStep, number> {
  const out: Record<TrialFunnelStep, number> = {
    signup_submitted: 0,
    email_confirmed: 0,
    trial_granted: 0,
    office_ready: 0,
  };
  for (const p of people) {
    if (p.internal) continue;
    out.signup_submitted += 1;
    if (!p.emailConfirmed) continue;
    out.email_confirmed += 1;
    if (!p.granted) continue;
    out.trial_granted += 1;
    if (p.officeReady) out.office_ready += 1;
  }
  return out;
}

/** Feature-076.7: a mesma contagem, separada por origem do cadastro. Puro. */
export function trialFunnelCountsByOrigin(
  people: readonly TrialFunnelPerson[],
): Record<TrialFunnelOrigin, Record<TrialFunnelStep, number>> {
  const out = {} as Record<TrialFunnelOrigin, Record<TrialFunnelStep, number>>;
  for (const origin of TRIAL_FUNNEL_ORIGINS) {
    out[origin] = trialFunnelCounts(
      people.filter((p) => (p.origin ?? "unknown") === origin),
    );
  }
  return out;
}

/** Valor do banco para a origem do funil (lista fechada). */
export function trialFunnelOrigin(
  signupVia: string | null | undefined,
): TrialFunnelOrigin {
  return signupVia === "password" ||
    signupVia === "google" ||
    signupVia === "microsoft"
    ? signupVia
    : "unknown";
}

type Db = Pick<
  PrismaClient,
  "saasSignupDraft" | "saasProvision" | "saasPromotionGrant" | "saasGrantEvent"
>;

/** Cadastros de teste criados em `[from, to)`. */
export async function loadTrialFunnel(
  db: Db,
  window: { from: Date; to: Date },
): Promise<Record<TrialFunnelStep, number>> {
  return trialFunnelCounts(await loadTrialFunnelPeople(db, window));
}

/** Feature-076.7: cadastros de teste em `[from, to)`, por origem. */
export async function loadTrialFunnelByOrigin(
  db: Db,
  window: { from: Date; to: Date },
): Promise<Record<TrialFunnelOrigin, Record<TrialFunnelStep, number>>> {
  return trialFunnelCountsByOrigin(await loadTrialFunnelPeople(db, window));
}

async function loadTrialFunnelPeople(
  db: Db,
  window: { from: Date; to: Date },
): Promise<TrialFunnelPerson[]> {
  const drafts = await db.saasSignupDraft.findMany({
    where: {
      intent: "trial",
      productKey: "erp_juridico",
      createdAt: { gte: window.from, lt: window.to },
    },
    select: {
      userId: true,
      signupVia: true,
      user: { select: { role: true, emailVerifiedAt: true } },
    },
  });
  const keys = drafts.map((d) =>
    provisionIdempotencyKey(d.userId, "erp_juridico"),
  );
  const provisions = keys.length
    ? await db.saasProvision.findMany({
        where: { idempotencyKey: { in: keys } },
        select: { idempotencyKey: true, organizationId: true },
      })
    : [];
  const orgIds = provisions.map((p) => p.organizationId);
  const [grants, ready] = orgIds.length
    ? await Promise.all([
        db.saasPromotionGrant.findMany({
          where: {
            organizationId: { in: orgIds },
            product: { key: "erp_juridico" },
          },
          select: { organizationId: true },
        }),
        db.saasGrantEvent.findMany({
          where: {
            organizationId: { in: orgIds },
            kind: OFFICE_READY_EVENT,
          },
          select: { organizationId: true },
        }),
      ])
    : [[], []];
  const orgByKey = new Map(
    provisions.map((p) => [p.idempotencyKey, p.organizationId]),
  );
  const granted = new Set(grants.map((g) => g.organizationId));
  const readySet = new Set(ready.map((r) => r.organizationId));
  return drafts.map((d) => {
    const org = orgByKey.get(provisionIdempotencyKey(d.userId, "erp_juridico"));
    return {
      internal: d.user.role === "admin",
      origin: trialFunnelOrigin(d.signupVia),
      emailConfirmed: d.user.emailVerifiedAt !== null,
      granted: org ? granted.has(org) : false,
      officeReady: org ? readySet.has(org) : false,
    };
  });
}
