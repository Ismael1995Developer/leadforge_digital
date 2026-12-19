import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authConfig } from "./auth.config";
import { prisma } from "@backend/lib/prisma";
import {
  consumeSharedRateLimit,
  peekSharedRateLimit,
  resetSharedRateLimit,
} from "@backend/lib/rate-limit-store";
import { trustedClientIp } from "@backend/lib/public-origin";
import { resolveClientIp } from "@backend/lib/security/client-ip";
import {
  verifyTotp,
  decryptTotpSecret,
  matchBackupCode,
} from "@backend/lib/2fa/service";
import {
  verifyTrustToken,
  TRUST_COOKIE,
} from "@backend/lib/2fa/trusted-device";
import { verifyTurnstile } from "@backend/lib/turnstile";
import { shouldRecheck } from "@backend/lib/monitoramento/revocation";
import { revalidateSessionToken } from "@backend/lib/auth/session-claims";
import { recordAccess } from "@backend/lib/monitoramento/access";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { signupSessionBlocksAgencyTenant } from "@backend/lib/saas-signup/isolation";
import { getDefaultTenantId } from "@backend/lib/tenant/context";
import { accessTenantForUser } from "@backend/lib/monitoramento/access-tenant";
import { canLoginWithPassword } from "@backend/lib/usuarios/types";
import { adultDeclarationPending } from "@backend/lib/auth/adult-gate";
import {
  CHECKOUT_TICKET_COOKIE,
  canEnterWithCheckoutTicket,
  consumeCheckoutLoginTicket,
} from "@backend/lib/auth/checkout-ticket";
import {
  buildSocialProviders,
  isProviderAccount,
  socialSignInCallback,
  socialTicketProvider,
} from "./auth.social";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  // Código 2FA (TOTP ou de backup) — exigido só se o usuário ativou.
  token: z.string().trim().optional(),
  // Token do Cloudflare Turnstile (anti-bot) — validado se estiver habilitado.
  turnstileToken: z.string().optional(),
  // "Permanecer conectado" — credencial chega como texto. Ausente = sessão
  // longa, o comportamento de antes da opção existir.
  stayConnected: z.enum(["true", "false"]).optional(),
});

/** Lê um cookie do header da requisição (para o selo de dispositivo confiável). */
function readCookie(
  request: Request | undefined,
  name: string,
): string | undefined {
  const header = request?.headers?.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return undefined;
}

/**
 * Janela em que um token já conferido é aceito sem nova ida ao banco.
 *
 * Sem cache, cada requisição autenticada viraria uma query a mais. Com ela,
 * "encerrar sessões" leva no máximo este intervalo para derrubar o cookie —
 * um minuto, explicitado na tela para ninguém achar que foi instantâneo.
 */
const REVOCATION_CACHE_MS = 60_000;

/**
 * Feature-076.4 — Google e Microsoft, desligados por padrão (flag + client id
 * e secret). Sem nenhum ligado, nem o `social-ticket` é registrado.
 */
const socialProviders = buildSocialProviders();

export const { handlers, signIn, signOut, auth, unstable_update } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    /**
     * Feature-076.4: o callback do Google ou da Microsoft NUNCA abre sessão.
     * Devolve um caminho (ticket de login gravado, ou recusa) e o Auth.js
     * redireciona sem criar o JWT. Credenciais seguem como antes.
     */
    signIn: socialSignInCallback,
    /**
     * Revogação real num modelo sem tabela de sessão.
     *
     * O cookie é a sessão: apagar linha nenhuma o invalida. Então todo token
     * é conferido contra `User.sessionsValidFrom` — emitido antes do marco,
     * ou de usuário desativado, o callback devolve `null` e o NextAuth
     * descarta a sessão. É o que separa revogar de "mudar um status visual".
     *
     * Mora aqui, e não em `auth.config.ts`, porque aquele arquivo roda também
     * no middleware (runtime edge, sem Prisma). Consequência assumida: o
     * middleware continua deixando a navegação passar, mas toda leitura e
     * escrita do painel passa por `auth()` daqui e é barrada.
     */
    async jwt(params) {
      // Defesa extra (076.4): conta OAuth/OIDC nunca vira sessão direto; o
      // `signIn` acima já redireciona antes de chegar aqui.
      if (isProviderAccount(params.account)) return null;
      const base = authConfig.callbacks?.jwt;
      const token = base ? await base(params) : params.token;
      if (!token) return token;

      const userId = token.id as string | undefined;
      if (!userId) return token;

      // Login recém-feito já é confiável — e é o instante em que o marco
      // passa a valer para os cookies ANTIGOS, não para este.
      if (params.user) {
        token.checkedAt = Date.now();
        return token;
      }

      // Feature-049: depois de completar a maioridade, a tela pede
      // `update()`; relê o banco na hora em vez de esperar a janela.
      if (params.trigger === "update") {
        return revalidateSessionToken(token, Date.now());
      }

      const agora = Date.now();
      if (
        !shouldRecheck(
          token.checkedAt as number | undefined,
          agora,
          REVOCATION_CACHE_MS,
        )
      ) {
        return token;
      }

      // Descarta a sessão revogada e renova papel/espaços do banco.
      return revalidateSessionToken(token, agora);
    },
  },
  providers: [
    Credentials({
      authorize: async (credentials, request) => {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        // Contexto do acesso — coletado uma vez e usado em qualquer saída.
        // User-Agent vira resumo ("Chrome · Windows") dentro de
        // `recordAccess`; o cru nunca é gravado.
        const userAgent = request?.headers.get("user-agent") ?? null;
        const origem = () => ({
          ip: request ? resolveClientIp(request.headers) : null,
          userAgent,
        });
        /**
         * Falha de login. `authorize` devolvia `null` em silêncio em cinco
         * pontos diferentes — sem isto não havia como investigar tentativa de
         * invasão. Nunca registra a senha nem o código 2FA, só o e-mail
         * tentado.
         */
        const recusar = async (tenantId?: string | null) => {
          // `null` (076.8): conta conhecida sem tenant a quem mostrar a
          // falha (cadastro SaaS sem escritório) — não vai para a agência.
          if (tenantId !== null) {
            await recordAccess({
              tenantId: tenantId ?? getDefaultTenantId(),
              kind: "LOGIN_FAILED",
              emailAttempted: parsed.data.email,
              ...origem(),
            });
          }
          return null;
        };
        /** Falha de conta conhecida: no tenant da própria conta (076.8). */
        const recusarConta = async (userId: string) =>
          recusar(await accessTenantForUser(userId));

        // Anti força-bruta: bloqueia após muitas tentativas (por e-mail e, se
        // houver proxy confiável, também por IP).
        const key = `login:${parsed.data.email.toLowerCase()}`;
        if (!(await consumeSharedRateLimit(key, 8, 15 * 60 * 1000)).ok) {
          return recusar();
        }
        const loginIp = request ? trustedClientIp(request) : "direct";
        if (
          loginIp !== "direct" &&
          !(
            await consumeSharedRateLimit(
              `login-ip:${loginIp}`,
              20,
              15 * 60 * 1000,
            )
          ).ok
        ) {
          return recusar();
        }

        // Anti-bot (Cloudflare Turnstile) — no-op se não configurado no .env.
        const remoteIp =
          loginIp === "direct" || loginIp === "untrusted" ? undefined : loginIp;
        if (!(await verifyTurnstile(parsed.data.turnstileToken, remoteIp))) {
          return recusar();
        }

        const user = await prisma.user.findUnique({
          where: { email: parsed.data.email },
          include: {
            tenantMemberships: {
              where: { active: true, tenant: { active: true } },
              orderBy: { createdAt: "asc" },
              take: 1,
              select: { tenantId: true },
            },
          },
        });
        if (!user) return recusar();
        if (!user.active) return recusarConta(user.id); // acesso desligado
        if (!user.emailVerifiedAt) return recusarConta(user.id);
        // Conta de IA nunca entra pela tela: o acesso dela é por chave de API.
        // Mesma resposta de senha errada, registrada como LOGIN_FAILED.
        if (!canLoginWithPassword(user)) return recusarConta(user.id);

        // `canLoginWithPassword` já recusou conta sem senha (076.5); a
        // checagem do hash nulo é só a segunda trava.
        if (!user.password) return recusarConta(user.id);
        const valid = await bcrypt.compare(parsed.data.password, user.password);
        if (!valid) return recusarConta(user.id);

        // 2FA (step-up): só exige o código se o usuário ativou E o dispositivo
        // NÃO é confiável, OU há sinal de risco (≥3 tentativas recentes para
        // este e-mail). Dispositivo confiável + sem risco → pula o 2FA.
        if (user.twoFactorEnabled) {
          const trustToken = readCookie(request, TRUST_COOKIE);
          const trusted = trustToken
            ? verifyTrustToken(trustToken, user.id)
            : false;
          const risky = (await peekSharedRateLimit(key)) >= 3;

          if (!trusted || risky) {
            const code = (parsed.data.token ?? "").replace(/\s+/g, "");
            if (!code) return recusarConta(user.id);

            let ok = false;
            if (user.twoFactorSecret) {
              const secret = decryptTotpSecret(user.twoFactorSecret);
              if (secret) ok = verifyTotp(secret, code);
            }
            // Fallback: código de backup (uso único → consome ao usar).
            if (!ok && user.twoFactorBackupCodes.length) {
              const idx = await matchBackupCode(
                user.twoFactorBackupCodes,
                code,
              );
              if (idx >= 0) {
                ok = true;
                const remaining = user.twoFactorBackupCodes.filter(
                  (_, i) => i !== idx,
                );
                await prisma.user.update({
                  where: { id: user.id },
                  data: { twoFactorBackupCodes: remaining },
                });
              }
            }
            if (!ok) return recusarConta(user.id);
          }
        }

        await resetSharedRateLimit(key); // sucesso → zera o contador do e-mail
        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        });

        const blocksAgency = await signupSessionBlocksAgencyTenant(user.id);
        const tenantId = blocksAgency
          ? null
          : (user.tenantMemberships[0]?.tenantId ?? getDefaultTenantId());
        if (tenantId) {
          await Promise.all([
            recordAccess({
              tenantId,
              kind: "LOGIN_SUCCESS",
              userId: user.id,
              ...origem(),
            }),
            recordActivity({
              tenantId,
              userId: user.id,
              actorName: user.name,
              type: "LOGIN",
              module: "acesso",
              entity: "User",
              entityId: user.id,
            }),
          ]);
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          spaces: user.spaces,
          whatsappSpaces: user.whatsappSpaces,
          ...(tenantId ? { tenantId } : { saasSignup: true as const }),
          // Feature-049: conta anterior à regra completa a maioridade antes de usar.
          adultPending: adultDeclarationPending(user),
          stayConnected: parsed.data.stayConnected !== "false",
        };
      },
    }),
    /**
     * Feature-036 — checkout do LegisPro: quem acabou de confirmar o código do
     * e-mail no MESMO navegador do cadastro entra sem digitar a senha de novo
     * (decisão do dono). Aceita só o ticket de uso único do cookie httpOnly
     * `lf_checkout_ticket` (5 min); conta com 2FA, Master, inativa ou sem
     * e-mail confirmado nunca entra por aqui.
     */
    Credentials({
      id: "checkout-ticket",
      name: "Checkout",
      credentials: {},
      authorize: async (_credentials, request) => {
        const userAgent = request?.headers.get("user-agent") ?? null;
        const ip = request ? resolveClientIp(request.headers) : null;
        const userId = await consumeCheckoutLoginTicket(
          prisma,
          readCookie(request, CHECKOUT_TICKET_COOKIE),
        );
        if (!userId) return null;
        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            spaces: true,
            whatsappSpaces: true,
            active: true,
            kind: true,
            emailVerifiedAt: true,
            twoFactorEnabled: true,
            isMasterAdmin: true,
            adultDeclaredAt: true,
            tenantMemberships: {
              where: { active: true, tenant: { active: true } },
              orderBy: { createdAt: "asc" },
              take: 1,
              select: { tenantId: true },
            },
          },
        });
        if (!user || !canEnterWithCheckoutTicket(user)) return null;
        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        });
        const blocksAgency = await signupSessionBlocksAgencyTenant(user.id);
        const tenantId = blocksAgency
          ? null
          : (user.tenantMemberships[0]?.tenantId ?? getDefaultTenantId());
        if (tenantId) {
          await recordAccess({
            tenantId,
            kind: "LOGIN_SUCCESS",
            userId: user.id,
            ip,
            userAgent,
          });
        }
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          spaces: user.spaces,
          whatsappSpaces: user.whatsappSpaces,
          ...(tenantId ? { tenantId } : { saasSignup: true as const }),
          adultPending: adultDeclarationPending(user),
          stayConnected: true,
        };
      },
    }),
    ...(socialProviders.length > 0
      ? [socialTicketProvider(), ...socialProviders]
      : []),
  ],
});
