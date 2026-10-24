import nodemailer from "leadforge-nodemailer";
import type { SendMailOptions } from "nodemailer";
import { getEmailConfig, type EmailConfig } from "./config";
import { assertLocalSendingAllowed, assertRealSmtpAllowed } from "./smtp-guard";
import { EMPRESA } from "@backend/lib/site";
import { escapeHtml } from "@backend/lib/shared/html";
import { sanitizeMessage } from "@backend/lib/observability/sanitize";
import {
  formatSenderFromHeader,
  isEmailSenderProfile,
  sanitizeFromDisplayName,
  type EmailSenderProfile,
} from "./sender-profile";

/**
 * Tipos para envio de e-mail
 */
export interface EmailOptions {
  to: string | string[];
  subject: string;
  html?: string;
  text?: string;
  /**
   * Reply-To explícito do caller. Se omitido, mantém o comportamento legado:
   * cai no endereço de `EMAIL_FROM` (caixa autenticada), NÃO no alias From.
   * Assim `ticket.opened` (solicitante) e demais callers sem replyTo não
   * herdam o alias automaticamente.
   */
  replyTo?: string;
  /**
   * Perfil fechado do registry — resolve o header From (alias).
   * Nunca passar endereço livre; profile inválido é ignorado com fallback
   * para `EMAIL_FROM` da config.
   */
  senderProfile?: EmailSenderProfile;
  cc?: string | string[];
  bcc?: string | string[];
  attachments?: Array<{
    filename: string;
    content?: string | Buffer;
    path?: string;
    contentType?: string;
  }>;
}

export interface EmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/** Cabeçalhos SMTP não podem carregar CR/LF (header injection). */
function hasHeaderInjection(value: string | undefined): boolean {
  return value != null && /[\r\n]/.test(value);
}

/**
 * O que o sender usa de um transporte. O nodemailer cumpre isto; nos testes,
 * um objeto com os mesmos dois métodos simula sucesso e falha sem rede.
 */
export interface EmailTransport {
  verify(): Promise<unknown>;
  sendMail(mail: SendMailOptions): Promise<{ messageId?: string }>;
}

export interface EmailSenderDeps {
  getConfig?: () => EmailConfig;
  /** Omitido = SMTP real (nodemailer), sujeito à trava de teste. */
  createTransport?: (config: EmailConfig) => EmailTransport;
}

function createSmtpTransport(config: EmailConfig): EmailTransport {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.auth,
    tls: {
      rejectUnauthorized: false, // Aceitar certificados auto-assinados se necessário
    },
    // PR 7 (envio de proposta): sem isso, o default do nodemailer é 60s
    // POR FASE — quem segura um lock/transação Postgres pela duração do
    // envio (`sendProposalByEmail`) precisa de uma falha rápida e
    // previsível em vez de ficar refém do default. `socketTimeout` é o
    // que mais importa na prática: o transporter é um singleton
    // (`this.transporter` abaixo) reaproveitado entre chamadas, então
    // `connectionTimeout`/`greetingTimeout` normalmente só entram em jogo
    // na 1ª conexão do processo.
    connectionTimeout: 8_000,
    greetingTimeout: 8_000,
    socketTimeout: 15_000,
  });
}

/**
 * Texto de erro SMTP seguro para log e para quem chama: sem a senha e o
 * usuário configurados (o provedor às vezes os ecoa), com e-mail, CPF e
 * telefone mascarados e tamanho limitado. Nunca o objeto de erro inteiro — ele
 * carrega `response` e `command` do diálogo SMTP.
 */
export function sanitizeSmtpError(
  error: unknown,
  config?: EmailConfig | null,
): string {
  let text =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Erro desconhecido ao enviar e-mail";
  for (const secret of [config?.auth.pass, config?.auth.user]) {
    if (secret) text = text.split(secret).join("[REDACTED]");
  }
  return sanitizeMessage(text);
}

/** Só os códigos do erro (EAUTH, 535…) — o que diagnostica sem expor nada. */
function smtpErrorCodes(error: unknown): {
  code?: string;
  responseCode?: number;
} {
  if (!error || typeof error !== "object") return {};
  const { code, responseCode } = error as {
    code?: unknown;
    responseCode?: unknown;
  };
  return {
    ...(typeof code === "string" ? { code } : {}),
    ...(typeof responseCode === "number" ? { responseCode } : {}),
  };
}

/**
 * Header From a partir do profile fechado, ou EMAIL_FROM da config.
 * Devolve objeto address/name (Nodemailer) — sem concatenar header à mão.
 * Profile inválido/ausente → From legado (sem falhar o envio).
 * Nunca define envelope; só o header From.
 */
export function resolveFromHeader(
  profile: EmailSenderProfile | undefined,
  config: EmailConfig,
): { name: string; address: string } {
  const legacy = {
    name: sanitizeFromDisplayName(config.from.name) || config.from.name,
    address: config.from.address,
  };
  if (!profile || !isEmailSenderProfile(profile)) {
    return legacy;
  }
  try {
    // Preferir o From já resolvido pela config do sender (testes injetam
    // getConfig). Alias ausente → config.from, não re-ler env à parte.
    const formatted = formatSenderFromHeader({
      profile,
      fallbackDisplayName: config.from.name,
      env: {
        ...process.env,
        EMAIL_FROM: config.from.address,
      },
    });
    if (!formatted.fromAliasEnv) {
      // Sem endereço no log — só o profile que caiu no fallback.
      console.warn(
        `[email] alias ausente para profile=${profile}; usando EMAIL_FROM`,
      );
    }
    return { name: formatted.displayName, address: formatted.address };
  } catch {
    return legacy;
  }
}

/**
 * Classe para envio de e-mails via SMTP
 */
class EmailSender {
  private transporter: EmailTransport | null = null;
  private readonly getConfig: () => EmailConfig;
  private readonly createTransport: (config: EmailConfig) => EmailTransport;
  /** Sem transporte injetado, o destino é o SMTP real — e a trava vale. */
  private readonly realSmtp: boolean;

  constructor(deps: EmailSenderDeps = {}) {
    this.getConfig = deps.getConfig ?? getEmailConfig;
    this.createTransport = deps.createTransport ?? createSmtpTransport;
    this.realSmtp = !deps.createTransport;
  }

  /**
   * Inicializar o transporter de e-mail
   */
  private async getTransporter(): Promise<EmailTransport> {
    // Antes do cache e antes das credenciais: num processo de teste o SMTP
    // real não nasce, com ou sem mock (ver smtp-guard.ts). No servidor local
    // de desenvolvimento, sem autorização explícita, também não — mesmo
    // motivo, outra trava (evita martelar o provedor com envio de teste).
    if (this.realSmtp) {
      assertRealSmtpAllowed();
      assertLocalSendingAllowed();
    }

    if (this.transporter) {
      return this.transporter;
    }

    const config = this.getConfig();
    const transporter = this.createTransport(config);

    // Verificar conexão
    try {
      await transporter.verify();
      console.log("✅ Servidor SMTP conectado com sucesso");
    } catch (error) {
      console.error(
        "❌ Erro ao verificar conexão SMTP:",
        sanitizeSmtpError(error, config),
        smtpErrorCodes(error),
      );
      throw new Error("Não foi possível conectar ao servidor de e-mail");
    }

    this.transporter = transporter;
    return transporter;
  }

  /**
   * Aquece o transporter (roda `verify()` se ainda não há um cacheado) sem
   * enviar nada — usado por fluxos que seguram lock/transação Postgres
   * enquanto mandam e-mail (revisão final PR #266, blocker 6:
   * `sendProposalByEmail`), pra tirar esse round-trip extra do caminho
   * crítico. Quando o transporter já está cacheado (processo de longa
   * duração, caso comum em produção), isto é instantâneo — nenhuma chamada
   * de rede. Nunca lança.
   */
  async ensureReady(): Promise<
    { ready: true } | { ready: false; error: string }
  > {
    try {
      await this.getTransporter();
      return { ready: true };
    } catch (error) {
      return {
        ready: false,
        error: error instanceof Error ? error.message : "Erro desconhecido",
      };
    }
  }

  /**
   * Enviar e-mail
   */
  async sendEmail(options: EmailOptions): Promise<EmailResult> {
    if (hasHeaderInjection(options.subject)) {
      return {
        success: false,
        error: "Assunto inválido: não pode conter quebra de linha",
      };
    }
    if (hasHeaderInjection(options.replyTo)) {
      return {
        success: false,
        error: "Reply-To inválido: não pode conter quebra de linha",
      };
    }

    let config: EmailConfig | null = null;
    try {
      const transporter = await this.getTransporter();
      config = this.getConfig();

      const fromHeader = resolveFromHeader(options.senderProfile, config);

      const mailOptions: SendMailOptions = {
        from: fromHeader,
        to: Array.isArray(options.to) ? options.to.join(", ") : options.to,
        subject: options.subject,
        html: options.html,
        text: options.text || this.htmlToText(options.html || ""),
        // Reply-To explícito do caller; senão caixa EMAIL_FROM (legado),
        // nunca o alias From — ver comentário em EmailOptions.replyTo.
        replyTo: options.replyTo || config.from.address,
        cc: options.cc
          ? Array.isArray(options.cc)
            ? options.cc.join(", ")
            : options.cc
          : undefined,
        bcc: options.bcc
          ? Array.isArray(options.bcc)
            ? options.bcc.join(", ")
            : options.bcc
          : undefined,
        attachments: options.attachments,
      };

      const info = await transporter.sendMail(mailOptions);

      return {
        success: true,
        messageId: info.messageId,
      };
    } catch (error: unknown) {
      const errorMessage = sanitizeSmtpError(error, config);
      console.error(
        "Erro ao enviar e-mail:",
        errorMessage,
        smtpErrorCodes(error),
      );
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Converter HTML para texto simples (fallback)
   */
  private htmlToText(html: string): string {
    return html
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();
  }
}

/**
 * Sender com dependências injetadas: testa sucesso e falha com um transporte
 * falso, sem rede e sem credencial. A instância da aplicação é a de baixo.
 */
export function createEmailSender(deps: EmailSenderDeps = {}) {
  return new EmailSender(deps);
}

// Instância singleton
const emailSender = createEmailSender();

/**
 * Função helper para enviar e-mail
 */
export async function sendEmail(options: EmailOptions): Promise<EmailResult> {
  return emailSender.sendEmail(options);
}

/**
 * Aquece o transporter ANTES de abrir uma transação/lock que vai chamar
 * `sendEmail` (ver `sendProposalByEmail`) — nunca lança: falha de conexão
 * vira `{ ready: false, error }`, pra quem chama decidir o que fazer sem
 * herdar exceção de infraestrutura de e-mail.
 */
export async function ensureEmailTransportReady(): Promise<
  { ready: true } | { ready: false; error: string }
> {
  return emailSender.ensureReady();
}

/**
 * Templates de e-mail pré-formatados
 */
export const emailTemplates = {
  /**
   * Template para formulário de contato
   */
  contactForm(data: {
    nome: string;
    email: string;
    telefone?: string;
    servico: string;
    mensagem: string;
  }): string {
    // `data` vem do formulário público do site — nunca interpolar cru no
    // HTML. Escapa só os valores externos; a estrutura do template abaixo
    // é escrita pelo próprio sistema e fica intocada.
    const nome = escapeHtml(data.nome);
    const email = escapeHtml(data.email);
    const telefone = data.telefone ? escapeHtml(data.telefone) : undefined;
    const servico = escapeHtml(data.servico);
    const mensagem = escapeHtml(data.mensagem);
    return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Nova Mensagem de Contato</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
            <h1 style="margin: 0; font-size: 24px;">Nova Mensagem de Contato</h1>
          </div>
          
          <div style="background: #f9f9f9; padding: 30px; border-radius: 0 0 10px 10px;">
            <h2 style="color: #667eea; margin-top: 0;">Informações do Cliente</h2>
            
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 10px; font-weight: bold; color: #555; width: 150px;">Nome:</td>
                <td style="padding: 10px; color: #333;">${nome}</td>
              </tr>
              <tr style="background: #fff;">
                <td style="padding: 10px; font-weight: bold; color: #555;">E-mail:</td>
                <td style="padding: 10px; color: #333;">
                  <a href="mailto:${email}" style="color: #667eea; text-decoration: none;">${email}</a>
                </td>
              </tr>
              ${
                telefone
                  ? `
              <tr>
                <td style="padding: 10px; font-weight: bold; color: #555;">Telefone:</td>
                <td style="padding: 10px; color: #333;">
                  <a href="tel:${telefone}" style="color: #667eea; text-decoration: none;">${telefone}</a>
                </td>
              </tr>
              `
                  : ""
              }
              <tr style="background: #fff;">
                <td style="padding: 10px; font-weight: bold; color: #555;">Tipo de Serviço:</td>
                <td style="padding: 10px; color: #333;">${servico}</td>
              </tr>
            </table>

            <h2 style="color: #667eea; margin-top: 30px;">Mensagem</h2>
            <div style="background: #fff; padding: 20px; border-radius: 5px; border-left: 4px solid #667eea;">
              <p style="margin: 0; white-space: pre-wrap; color: #555;">${mensagem}</p>
            </div>
            
            <div style="margin-top: 30px; padding: 15px; background: #fff; border-radius: 5px; text-align: center;">
              <p style="margin: 0; color: #777; font-size: 12px;">
                Esta mensagem foi enviada através do formulário de contato do site leadforgedigital.com.br
              </p>
            </div>
          </div>
        </body>
      </html>
    `;
  },

  /**
   * Template para confirmação de recebimento
   */
  contactConfirmation(data: { nome: string }): string {
    // Mesmo motivo de contactForm acima: `data.nome` vem do visitante.
    const nome = escapeHtml(data.nome);
    return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Mensagem Recebida</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
            <h1 style="margin: 0; font-size: 24px;">Mensagem Recebida! ✅</h1>
          </div>
          
          <div style="background: #f9f9f9; padding: 30px; border-radius: 0 0 10px 10px;">
            <p style="color: #333; font-size: 16px;">Olá <strong>${nome}</strong>,</p>
            
            <p style="color: #555;">
              Recebemos sua mensagem e entraremos em contato em até 24 horas úteis.
            </p>
            
            <p style="color: #555;">
              Enquanto isso, você pode nos contatar diretamente pelo WhatsApp:
              <a href="https://wa.me/${EMPRESA.whatsapp}" style="color: #667eea; text-decoration: none;">${EMPRESA.telefoneExibicao}</a>
            </p>

            <div style="margin-top: 30px; padding: 15px; background: #fff; border-radius: 5px; text-align: center;">
              <p style="margin: 0; color: #777; font-size: 12px;">
                Atenciosamente,<br>
                <strong>${EMPRESA.nome}</strong><br>
                Marketing digital, sites e automação
              </p>
            </div>
          </div>
        </body>
      </html>
    `;
  },
};
