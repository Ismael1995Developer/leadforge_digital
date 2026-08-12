/**
 * Valida URLs administradas pelo painel (CTA de pacote, vídeo de
 * demonstração etc.) antes de gravar — só aceita http(s), rejeita esquemas
 * como `javascript:`/`data:` e texto que não é URL. Diferente de
 * `isPublicHttpUrl` em lib/diagnostico/audit.ts (que bloqueia IPs privados
 * pra proteger um fetch server-side): aqui o valor nunca é buscado pelo
 * servidor, só renderizado como href/src no navegador do visitante.
 */
export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}
