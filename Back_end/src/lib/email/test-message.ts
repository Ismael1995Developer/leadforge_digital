/**
 * A mensagem de teste de SMTP, e o que pode aparecer nela.
 *
 * Separada da rota para ser testável sem rede: o risco aqui não é o HTML
 * ficar feio, é a mensagem (ou o erro devolvido à tela) carregar credencial.
 * Quem configura SMTP está a um passo de colar a senha num chamado de
 * suporte, e um erro cru do Nodemailer inclui host, usuário e às vezes o
 * desafio de autenticação inteiro.
 */

/** Escapa texto para inserção segura em HTML. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const TEST_EMAIL_SUBJECT = "LeadForge — teste de envio";

/**
 * Corpo do e-mail de teste.
 *
 * Sem dado de cliente, sem token e sem nada do ambiente: se esta mensagem
 * for parar na caixa errada (é o que um teste de SMTP mal endereçado faz),
 * ela não pode entregar nada além da própria existência.
 */
export function renderTestEmail(sentAt: Date): string {
  const quando = sentAt.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827;">
  <div style="max-width:560px;margin:0 auto;padding:24px;">
    <div style="background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:24px;">
      <h1 style="margin:0 0 12px;font-size:18px;">Envio de e-mail funcionando</h1>
      <p style="margin:0 0 8px;font-size:14px;color:#374151;">
        Esta é uma mensagem de teste disparada pelo painel do LeadForge. Se ela chegou,
        o servidor de e-mail está configurado corretamente.
      </p>
      <p style="margin:0;font-size:12px;color:#6b7280;">Enviada em ${esc(quando)}.</p>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Traduz a falha do SMTP em algo acionável, sem repassar o erro cru.
 *
 * O erro do Nodemailer é útil para quem está configurando — e é exatamente
 * por isso que ele costuma trazer host, usuário e o diálogo de autenticação.
 * Aqui ele vira categoria: quem lê descobre O QUE corrigir sem receber nada
 * que possa ser colado num lugar público.
 */
export function describeEmailFailure(error: unknown): string {
  const bruto = error instanceof Error ? error.message : String(error ?? "");

  if (/535|authentication failed|invalid login|EAUTH/i.test(bruto)) {
    return "O servidor recusou as credenciais (usuário ou senha do SMTP). Confira SMTP_USER e SMTP_PASS nas variáveis de ambiente.";
  }
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(bruto)) {
    return "O endereço do servidor de e-mail não foi encontrado. Confira SMTP_HOST.";
  }
  if (/ECONNREFUSED|ETIMEDOUT|ESOCKET|timeout/i.test(bruto)) {
    return "Não foi possível conectar ao servidor de e-mail. Confira SMTP_HOST, SMTP_PORT e se a saída SMTP não está bloqueada.";
  }
  if (/self[- ]signed|certificate|SSL|TLS/i.test(bruto)) {
    return "Falha na negociação TLS com o servidor. Confira SMTP_PORT e SMTP_SECURE.";
  }
  if (/550|551|553|recipient|mailbox/i.test(bruto)) {
    return "O servidor aceitou a conexão mas recusou o destinatário. Confira o endereço informado.";
  }

  // Nada reconhecido: genérico, de propósito. Repassar o texto bruto seria o
  // único caminho por onde uma credencial escaparia para a tela, e um caso
  // não mapeado não vale esse risco — o erro completo fica no log do
  // servidor, onde quem investiga já tem acesso.
  return "O envio falhou. Consulte os logs do servidor para o detalhe técnico.";
}
