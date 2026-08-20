/**
 * Template do e-mail operacional de "ausência de atividade" (Fase 13) — canal
 * EMAIL da Central de Notificações. Mesmo shell branded navy/laranja de
 * `lib/contratos/emails.ts`/`lib/cobranca/emails.ts` (não extraído pra um
 * helper compartilhado — mesma decisão de manter cada domínio de e-mail
 * autocontido já tomada nos outros dois).
 */

const NAVY = "#0B1F66";
const ORANGE = "#F2531B";

function shell(title: string, inner: string): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/></head>
<body style="margin:0;font-family:Arial,Helvetica,sans-serif;background:#f4f5f7;color:#1a1a1a;">
  <div style="max-width:600px;margin:0 auto;padding:24px;">
    <div style="background:${NAVY};color:#fff;padding:24px;border-radius:12px 12px 0 0;">
      <h1 style="margin:0;font-size:20px;">${title}</h1>
      <p style="margin:6px 0 0;font-size:13px;opacity:.8;">LeadForge</p>
    </div>
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      ${inner}
    </div>
    <p style="text-align:center;font-size:11px;color:#9ca3af;margin-top:16px;">
      Este é um e-mail automático do LeadForge. Em caso de dúvida, procure seu gestor.
    </p>
  </div>
</body></html>`;
}

/**
 * E-mail de escalada de "sem tarefa em andamento" — texto EXATO do briefing
 * da Fase 13 (linguagem informativa, nunca punitiva). `name`/`minutesIdle`
 * são os únicos dados variáveis; `meuDiaUrl` é sempre montada pelo caller a
 * partir de `NEXT_PUBLIC_BASE_URL` (nunca uma URL arbitrária vinda de fora).
 */
export function activityMissingEmail(params: {
  name: string;
  minutesIdle: number;
  meuDiaUrl: string;
}): { subject: string; html: string } {
  const { name, minutesIdle, meuDiaUrl } = params;
  const inner = `
    <p style="font-size:15px;">Olá, <strong>${name}</strong>.</p>
    <p style="font-size:14px;line-height:1.6;">
      Você está em sua jornada e há aproximadamente <strong>${minutesIdle} minutos</strong>
      não existe uma tarefa em andamento registrada no LeadForge.
    </p>
    <p style="font-size:14px;line-height:1.6;">
      Para manter o controle das atividades e horas, abra o Meu Dia e inicie a
      tarefa em que está trabalhando.
    </p>
    <div style="text-align:center;margin:24px 0;">
      <a href="${meuDiaUrl}" style="display:inline-block;background:${ORANGE};color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 32px;border-radius:8px;">Abrir Meu Dia</a>
    </div>
    <p style="font-size:12px;color:#888;line-height:1.6;">
      Se o botão não funcionar, copie e cole este link no navegador:<br/>
      <a href="${meuDiaUrl}" style="color:${NAVY};word-break:break-all;">${meuDiaUrl}</a>
    </p>`;
  return {
    subject: "LeadForge — atividade sem tarefa registrada",
    html: shell("Sem atividade registrada", inner),
  };
}
