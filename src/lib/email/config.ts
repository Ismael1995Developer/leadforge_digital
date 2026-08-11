/**
 * Configuração do servidor de e-mail SMTP
 *
 * Baseado nas configurações do Hostinger:
 * - SMTP: smtp.hostinger.com:465 (SSL/TLS)
 * - IMAP: imap.hostinger.com:993 (SSL/TLS)
 * - POP: pop.hostinger.com:995 (SSL/TLS)
 */

export interface EmailConfig {
  host: string;
  port: number;
  secure: boolean; // true para SSL/TLS na porta 465
  auth: {
    user: string;
    pass: string;
  };
  from: {
    name: string;
    address: string;
  };
}

/**
 * Obter configuração do servidor de e-mail a partir das variáveis de ambiente
 */
export function getEmailConfig(): EmailConfig {
  const host = process.env.SMTP_HOST || "smtp.hostinger.com";
  const port = parseInt(process.env.SMTP_PORT || "465", 10);
  const secure = process.env.SMTP_SECURE !== "false"; // default true para porta 465
  const user = process.env.SMTP_USER || process.env.EMAIL_USER || "";
  const pass = process.env.SMTP_PASS || process.env.EMAIL_PASSWORD || "";
  // Identidade da marca atual — antes caía em "José Ismael - Portfolio", nome
  // do portfólio pessoal antigo, que aparecia como remetente para o cliente.
  // Ambos continuam sobrescrevíveis por variável de ambiente.
  const fromEmail =
    process.env.EMAIL_FROM || user || "contato@leadforgedigital.com.br";
  const fromName = process.env.EMAIL_FROM_NAME || "LeadForge Digital";

  if (!user || !pass) {
    throw new Error(
      "Configurações de e-mail não encontradas. Configure SMTP_USER e SMTP_PASS nas variáveis de ambiente.",
    );
  }

  return {
    host,
    port,
    secure,
    auth: {
      user,
      pass,
    },
    from: {
      name: fromName,
      address: fromEmail,
    },
  };
}

/**
 * Validação das configurações de e-mail
 */
export function validateEmailConfig(): { valid: boolean; error?: string } {
  try {
    const config = getEmailConfig();

    if (!config.auth.user) {
      return { valid: false, error: "SMTP_USER não configurado" };
    }

    if (!config.auth.pass) {
      return { valid: false, error: "SMTP_PASS não configurado" };
    }

    if (!config.from.address) {
      return { valid: false, error: "EMAIL_FROM não configurado" };
    }

    return { valid: true };
  } catch (error: unknown) {
    const errorMessage =
      error instanceof Error ? error.message : "Erro desconhecido";
    return { valid: false, error: errorMessage };
  }
}
