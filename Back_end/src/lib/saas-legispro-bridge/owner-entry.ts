/**
 * "Abrir LegisPro" (Feature-033.D2): o titular da organização entra no
 * escritório dele no LegisPro sem digitar senha, por um link de acesso de uso
 * único.
 *
 * Token (a LeadForge emite, o LegisPro só confere em
 * `/api/platform/owner/enter`):
 *
 *   base64url(JSON {aud:"owner", jti, tenantSlug, userEmail, iat, exp}) + "." +
 *   base64url(HMAC-SHA256(`${LEGISPRO_PLATFORM_SECRET}:owner`, parte1))
 *
 * - validade de 5 minutos e uso único (o `jti` é gravado no LegisPro);
 * - amarrado ao USUÁRIO (e-mail do titular) e ao ESCRITÓRIO (`tenantSlug`);
 * - a chave da assinatura é derivada com o sufixo `:owner`: um token de entrada
 *   de suporte (Feature-030, chave pura) não vale como de titular e vice-versa;
 * - quem pode pedir: o titular logado da organização que tem o `erp_juridico`
 *   (a organização sai da sessão, nunca do corpo). Master, conta de IA e quem
 *   só é membro não entram por aqui.
 * - antes de emitir, sincroniza o escritório (idempotente): se a ponte esteve
 *   inerte, o escritório é criado agora em vez de o titular cair num erro.
 * SSO completo (OAuth) fica para depois.
 */

import { createHmac, randomBytes } from "node:crypto";
import { prisma } from "@backend/lib/prisma";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { resolveHolder } from "../saas-billing/holder";
import { AGENCY_CRM_SPACE, AGENCY_CRM_TENANT_ID } from "../saas-crm/agency";
import { organizationTenantSlug } from "../saas-signup/organization-tenant";
import { readBridgeConfig } from "./client";
import { syncOrganizationToLegispro } from "./sync";

export const OWNER_TOKEN_TTL_S = 300;
export const OWNER_TOKEN_AUD = "owner";

export interface OwnerTokenPayload {
  aud: typeof OWNER_TOKEN_AUD;
  jti: string;
  tenantSlug: string;
  userEmail: string;
  iat: number;
  exp: number;
}

export function signOwnerToken(
  payload: OwnerTokenPayload,
  secret: string,
): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const sig = createHmac("sha256", `${secret}:owner`)
    .update(body)
    .digest("base64url");
  return `${body}.${sig}`;
}

export type OwnerEntryResult =
  | { ok: true; url: string }
  | {
      ok: false;
      reason:
        | "disabled"
        | "no_product"
        | "not_provisioned"
        | "legispro_unavailable"
        | "rate_limited";
    };

type Env = Readonly<Record<string, string | undefined>>;

/** Domínio público do LegisPro (o mesmo que o LegisPro usa como padrão). */
export const LEGISPRO_PRODUCTION_URL =
  "https://legispro.leadforgedigital.com.br";

/**
 * Base pública do LegisPro (https em produção; http só em loopback, fora de
 * produção).
 *
 * Bug-032: em produção um endereço local (`localhost`/`127.0.0.1`, o endereço
 * interno do container) mandava o cliente para uma página local em vez do
 * LegisPro. Em produção, valor local, inválido ou ausente cai no domínio
 * público do produto — a mesma regra do `resolvePublicUrl` do LegisPro.
 */
export function legisproPublicUrl(env: Env = process.env): string | null {
  const production = env.NODE_ENV === "production";
  const raw = env.LEGISPRO_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!raw) return production ? LEGISPRO_PRODUCTION_URL : null;
  try {
    const url = new URL(raw);
    const loopback =
      url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (production && loopback) return LEGISPRO_PRODUCTION_URL;
    if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) {
      return production ? LEGISPRO_PRODUCTION_URL : null;
    }
    return url.origin;
  } catch {
    return production ? LEGISPRO_PRODUCTION_URL : null;
  }
}

export interface OwnerEntryDeps {
  now: () => Date;
  env: Env;
  sync: typeof syncOrganizationToLegispro;
}

export async function buildLegisproOwnerEntry(
  userId: string,
  deps: Partial<OwnerEntryDeps> = {},
): Promise<OwnerEntryResult> {
  const env = deps.env ?? process.env;
  const now = deps.now?.() ?? new Date();
  const sync = deps.sync ?? syncOrganizationToLegispro;
  const secret = env.LEGISPRO_PLATFORM_SECRET?.trim();
  const base = legisproPublicUrl(env);
  if (!secret || !base) return { ok: false, reason: "disabled" };

  // Lança HolderError (403/404) para quem não é o titular: a rota traduz.
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  if (
    !(
      await consumeSharedRateLimit(`legispro-owner-entry:${userId}`, 10, 60_000)
    ).ok
  ) {
    return { ok: false, reason: "rate_limited" };
  }

  const org = await prisma.saasOrganization.findUnique({
    where: { id: holder.organizationId },
    select: {
      id: true,
      tenantId: true,
      products: {
        where: { product: { key: "erp_juridico" } },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (!org || org.products.length === 0) {
    return { ok: false, reason: "no_product" };
  }
  if (!org.tenantId) return { ok: false, reason: "not_provisioned" };

  // O escritório precisa existir no LegisPro. Idempotente; se a ponte esteve
  // desligada, cria agora. Sem a ponte configurada, não há o que sincronizar.
  if (readBridgeConfig(env as NodeJS.ProcessEnv)) {
    const synced = await sync(org.id);
    if (synced.kind === "failed") {
      return { ok: false, reason: "legispro_unavailable" };
    }
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });
  if (!user?.email) return { ok: false, reason: "no_product" };

  const iat = Math.floor(now.getTime() / 1000);
  const token = signOwnerToken(
    {
      aud: OWNER_TOKEN_AUD,
      jti: randomBytes(18).toString("base64url"),
      tenantSlug: organizationTenantSlug(org.id),
      userEmail: user.email.toLowerCase(),
      iat,
      exp: iat + OWNER_TOKEN_TTL_S,
    },
    secret,
  );
  // Trilha sem dado pessoal: só a organização.
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.legispro_owner_entry",
    message: `Acesso ao LegisPro emitido para a organização ${org.id}.`,
  }).catch(() => undefined);
  return {
    ok: true,
    url: `${base}/api/platform/owner/enter?token=${encodeURIComponent(token)}`,
  };
}
