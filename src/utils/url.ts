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

/** true se a URL for um embed de player externo (YouTube/Vimeo) — precisa de
 *  `<iframe>`, diferente de um arquivo de vídeo direto (.mp4 etc.), que usa
 *  `<video src>`. Usado por qualquer player configurável pelo painel (vídeo
 *  de demonstração, vídeos da seção "Plataforma em ação"). */
export function isEmbedVideoUrl(value: string): boolean {
  if (!isHttpUrl(value)) return false;
  try {
    const host = new URL(value).hostname.replace(/^www\./, "");
    return (
      host === "youtube.com" ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube.com") ||
      host === "player.vimeo.com" ||
      host === "vimeo.com"
    );
  } catch {
    return false;
  }
}
