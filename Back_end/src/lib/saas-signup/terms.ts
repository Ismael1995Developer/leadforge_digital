/**
 * Aceite dos Termos de Uso e da Política de Privacidade no cadastro
 * (Feature-033.C3). Versões vigentes e a regra de IP guardado. Módulo PURO
 * (o formulário também importa as versões).
 *
 * Ao mudar o texto de uma das páginas (`/politicas/termos`, `/politicas/privacidade`),
 * suba a versão aqui: quem se cadastrar depois aceita a nova.
 */
// 2026-11-23 (Feature-049): seção de idade mínima e ECA Digital.
export const SIGNUP_TERMS_VERSION = "2026-11-23";
export const SIGNUP_PRIVACY_VERSION = "2026-11";

/**
 * Declaração de maioridade e ciência do ECA Digital (Feature-049). Mudou o
 * texto, sobe a versão: quem declarar depois grava a nova.
 */
export const ADULT_DECLARATION_VERSION = "2026-11";
export const ADULT_DECLARATION_TEXT =
  "Declaro, sob minha responsabilidade, que tenho 18 anos ou mais e que conheço o Estatuto Digital da Criança e do Adolescente (Lei 15.211/2025).";

export const SIGNUP_TERMS_PATH = "/politicas/termos";
export const SIGNUP_PRIVACY_PATH = "/politicas/privacidade";

/**
 * IP guardado no registro do aceite (LGPD: minimização). IPv4 perde o último
 * octeto; IPv6 guarda só os 3 primeiros grupos. `direct`/`untrusted` (sem proxy
 * confiável) viram `null`.
 */
export function truncateIpForConsent(
  ip: string | null | undefined,
): string | null {
  if (!ip || ip === "direct" || ip === "untrusted") return null;
  if (ip.includes(":")) {
    const groups = ip.split(":").filter(Boolean).slice(0, 3);
    return groups.length > 0 ? `${groups.join(":")}::` : null;
  }
  const octets = ip.split(".");
  if (octets.length !== 4) return null;
  return `${octets.slice(0, 3).join(".")}.0`;
}
