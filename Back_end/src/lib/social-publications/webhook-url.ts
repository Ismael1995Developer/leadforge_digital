/**
 * Validação anti-SSRF do campo "Webhook do n8n" das Automações. Só passa uma
 * URL HTTPS cujo hostname seja exatamente o domínio permitido (ver
 * `resolveN8nWebhookAllowedDomain` — N8N_WEBHOOK_ALLOWED_DOMAIN ou, na
 * ausência dele, o hostname de N8N_BASE_URL) ou um subdomínio dele —
 * bloqueia IP literal, localhost e faixas privadas/link-local, mesmo que
 * "pareçam" o domínio certo. `isAllowedN8nWebhookUrl` é pura, sem I/O (não
 * resolve DNS — a defesa é por allowlist de hostname, não checagem de rede
 * em tempo real); só `resolveN8nWebhookAllowedDomain` lê `process.env`.
 */

const IPV4_LITERAL = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

// Um hostname literal de IP nunca é igual (nem subdomínio de) um nome de
// domínio configurado — rejeitar aqui é defesa em profundidade explícita
// (evita que um `allowedDomain` mal configurado como IP vire uma brecha),
// não a única barreira: `isAllowedHostname` já rejeitaria por não bater.
function isIpLiteralHostname(hostname: string): boolean {
  if (IPV4_LITERAL.test(hostname)) return true;
  // IPv6 vem entre colchetes no URL.hostname (ex.: "[::1]") ou contém ":".
  if (hostname.startsWith("[") || hostname.includes(":")) return true;
  return false;
}

function isAllowedHostname(hostname: string, allowedDomain: string): boolean {
  const host = hostname.toLowerCase();
  const domain = allowedDomain.toLowerCase().trim();
  return host === domain || host.endsWith(`.${domain}`);
}

export function isAllowedN8nWebhookUrl(
  rawUrl: string,
  allowedDomain: string | undefined | null,
): boolean {
  if (!allowedDomain?.trim()) return false; // sem domínio configurado → falha fechado

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }

  if (url.protocol !== "https:") return false;

  const hostname = url.hostname;
  if (!hostname || hostname === "localhost") return false;
  if (isIpLiteralHostname(hostname)) return false;

  return isAllowedHostname(hostname, allowedDomain);
}

/**
 * Domínio permitido pro webhook das automações: usa `N8N_WEBHOOK_ALLOWED_DOMAIN`
 * se configurado explicitamente; senão deriva do hostname de `N8N_BASE_URL` —
 * a mesma instância já usada pela aba Automações (via env, ver lib/n8n/client.ts)
 * pra listar workflows/status — evita pedir a mesma configuração duas vezes.
 * Não consulta a conexão salva no banco (Configurações): essa checagem
 * precisa ser síncrona (roda dentro de um `.refine()` do Zod), então só
 * enxerga o fallback via env. Quem configura o n8n só pelo painel (sem
 * `N8N_BASE_URL` no `.env`) deve setar `N8N_WEBHOOK_ALLOWED_DOMAIN` à parte.
 */
export function resolveN8nWebhookAllowedDomain(): string | undefined {
  const explicit = process.env.N8N_WEBHOOK_ALLOWED_DOMAIN?.trim();
  if (explicit) return explicit;

  const baseUrl = process.env.N8N_BASE_URL?.trim();
  if (!baseUrl) return undefined;
  try {
    return new URL(baseUrl).hostname || undefined;
  } catch {
    return undefined;
  }
}
