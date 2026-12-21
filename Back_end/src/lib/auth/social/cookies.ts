/**
 * Feature-076.4 — cookies e destinos do login social. Módulo PURO.
 *
 * Cookies próprios do fluxo (os de `state`, `nonce` e PKCE são do Auth.js):
 * - vínculo do navegador: criado em `/api/auth/social/iniciar`, antes de sair
 *   para o provedor; o ticket guarda o hash dele;
 * - ticket: criado no callback do provedor, consumido em `/login/social`;
 * - destino: caminho interno (`safeNextPath`) para depois do login;
 * - contexto do cadastro (076.5): produto, intenção e indicação escolhidos
 *   antes de sair, assinados e presos ao vínculo (`signup-context.ts`).
 * - intenção de conta (076.6): vincular ou reautenticar, gravada por uma rota
 *   com sessão e presa ao vínculo (`account-intent.ts`).
 *
 * Todos httpOnly, `SameSite=Lax` (o retorno do provedor é navegação GET de
 * outro site, e `Lax` deixa o cookie ir só nesse caso) e `Path=/`. Em HTTPS
 * levam `Secure` e o prefixo `__Host-`, que proíbe `Domain`: um subdomínio não
 * consegue plantar o cookie (cookie tossing).
 */

export const SOCIAL_BIND_COOKIE_BASE = "lf_social_bind";
export const SOCIAL_TICKET_COOKIE_BASE = "lf_social_ticket";
export const SOCIAL_NEXT_COOKIE_BASE = "lf_social_next";
/** Feature-076.5: contexto do cadastro, assinado e preso ao vínculo. */
export const SOCIAL_SIGNUP_COOKIE_BASE = "lf_social_signup";
/** Feature-076.6: intenção de vincular ou reautenticar, gravada com sessão. */
export const SOCIAL_ACCOUNT_COOKIE_BASE = "lf_social_account";

/** Destinos fixos. Nenhum leva dado da pessoa nem o motivo técnico. */
export const SOCIAL_REDIRECT = {
  /** Ticket de login gravado: a tela conclui a entrada (e pede o 2FA). */
  ticket: "/login/social",
  /** Feature-076.5: ticket de cadastro gravado; a tela pede termos e idade. */
  signup: "/cadastro/social",
  /** Sem conta ligada a esta identidade e sem cadastro começado. */
  noAccount: "/login?social=sem-conta",
  /** E-mail comprovado pelo provedor já tem conta: entrar com a senha. */
  existingAccount: "/login?social=conta-existente",
  /** Recusa, provedor desligado, erro do provedor ou do token. */
  unavailable: "/login?social=indisponivel",
  /** Vínculo do navegador ausente ou vencido: começar de novo. */
  expired: "/login?social=expirado",
} as const;

/**
 * Feature-076.8: a ponte "Entrar com LeadForge" do LegisPro. Caminho exato
 * (sem prefixo, sem query); `safeNextPath` do login aceita este valor.
 */
export const LEGISPRO_ENTRY_PATH = "/api/saas/legispro/entrar";

/**
 * Bug-047: quando o callback recusa (`?social=…`) e o login social começou a
 * caminho da ponte do LegisPro, o destino continua o da ponte. Assim o login
 * com senha da mesma tela volta ao LegisPro. Só o caminho exato da ponte, lido
 * do cookie `lf_social_next` deste navegador; qualquer outro valor é
 * ignorado. O destino é sempre a constante, nunca o valor do cookie.
 */
export function socialNoticeRedirect(
  notice: string,
  nextCookie: string | null | undefined,
): string {
  if (nextCookie !== LEGISPRO_ENTRY_PATH) return notice;
  return `${notice}&next=${encodeURIComponent(LEGISPRO_ENTRY_PATH)}`;
}

/**
 * Feature-076.6: avisos da segurança da conta (`?social=…` na tela de volta).
 * Nenhum diz a que conta pertence uma identidade recusada.
 */
export const SOCIAL_ACCOUNT_NOTICE_TEXT = {
  vincular: "Confira e confirme o novo acesso abaixo.",
  reautenticado: "Identidade confirmada. Conclua a ação nos próximos minutos.",
  "codigo-enviado":
    "Login confirmado. Enviamos um código para o e-mail da conta: digite-o para concluir a ação nos próximos 10 minutos.",
  "ja-vinculado": "Esse acesso já está vinculado à sua conta.",
  "provedor-ocupado":
    "Sua conta já tem um acesso desse provedor. Desvincule o atual antes de vincular outro.",
  indisponivel:
    "Não foi possível usar esse acesso. Tente de novo com outra conta do provedor.",
  expirado: "O tempo para concluir acabou. Tente de novo.",
} as const;

export type SocialAccountNotice = keyof typeof SOCIAL_ACCOUNT_NOTICE_TEXT;

export function socialAccountNotice(
  raw: string | string[] | null | undefined,
): SocialAccountNotice | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value &&
    Object.prototype.hasOwnProperty.call(SOCIAL_ACCOUNT_NOTICE_TEXT, value)
    ? (value as SocialAccountNotice)
    : null;
}

export type SocialNotice =
  "sem-conta" | "conta-existente" | "indisponivel" | "expirado";

/** Textos do `/login?social=…`. Nenhum diz se um e-mail existe, salvo
 * `conta-existente`, que só aparece a quem o provedor comprovou o e-mail. */
export const SOCIAL_NOTICE_TEXT: Record<SocialNotice, string> = {
  "sem-conta":
    "Não encontramos uma conta ligada a este acesso. Entre com e-mail e senha.",
  "conta-existente":
    "Já existe uma conta com este e-mail. Entre com e-mail e senha.",
  indisponivel:
    "Não foi possível entrar com essa conta agora. Tente de novo ou entre com e-mail e senha.",
  expirado: "O tempo para concluir o acesso acabou. Tente de novo.",
};

const LINK_LATER =
  "Para usar este acesso nas próximas vezes, vincule-o depois em Configurações › Métodos de acesso, se a sua conta permitir.";

/**
 * Bug-047: os mesmos avisos a caminho do LegisPro (`next` da ponte), com o
 * caminho que segue: e-mail e senha voltam ao LegisPro pela ponte. Nenhum diz
 * mais sobre a conta do que o aviso de sempre.
 */
export const SOCIAL_NOTICE_LEGISPRO_TEXT: Record<SocialNotice, string> = {
  "sem-conta": `Não encontramos uma conta ligada a este acesso. Entre com e-mail e senha para continuar no LegisPro. ${LINK_LATER}`,
  "conta-existente": `Já existe uma conta com este e-mail. Entre com e-mail e senha para continuar no LegisPro. ${LINK_LATER}`,
  indisponivel:
    "Não foi possível entrar com essa conta agora. Entre com e-mail e senha para continuar no LegisPro, ou tente de novo.",
  expirado:
    "O tempo para concluir o acesso acabou. Tente de novo ou entre com e-mail e senha para continuar no LegisPro.",
};

export function socialNotice(
  raw: string | string[] | null | undefined,
): SocialNotice | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value &&
    Object.prototype.hasOwnProperty.call(SOCIAL_NOTICE_TEXT, value)
    ? (value as SocialNotice)
    : null;
}

type Env = Record<string, string | undefined>;

/** Mesmo critério do cookie de sessão (`auth.config.ts`): HTTPS pelo AUTH_URL. */
export function socialCookiesSecure(env: Env = process.env): boolean {
  return (env.AUTH_URL ?? env.NEXTAUTH_URL ?? "").startsWith("https://");
}

export function socialCookieName(base: string, env: Env = process.env): string {
  return socialCookiesSecure(env) ? `__Host-${base}` : base;
}

/** `Set-Cookie` para gravar (`maxAgeSeconds > 0`) ou apagar (`0`). */
export function serializeSocialCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  env: Env = process.env,
): string {
  const parts = [
    `${name}=${maxAgeSeconds > 0 ? encodeURIComponent(value) : ""}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (maxAgeSeconds <= 0) parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  if (socialCookiesSecure(env)) parts.push("Secure");
  return parts.join("; ");
}

/** Lê um cookie do cabeçalho `cookie`. */
export function readCookieHeader(
  header: string | null | undefined,
  name: string,
): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
