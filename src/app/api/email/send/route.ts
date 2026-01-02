import { NextRequest, NextResponse } from "next/server";
import { sendEmail, emailTemplates, validateEmailConfig } from "@/lib/email";

/**
 * POST /api/email/send
 *
 * Endpoint para envio de e-mails através do servidor SMTP
 *
 * Body:
 * - type: tipo de e-mail ('contact', 'notification', 'custom')
 * - to: destinatário (string ou array)
 * - subject: assunto
 * - data: dados do e-mail (varia conforme o tipo)
 * - html: HTML customizado (opcional, para tipo 'custom')
 */
export async function POST(request: NextRequest) {
  try {
    // Validar configurações de e-mail
    const configValidation = validateEmailConfig();
    if (!configValidation.valid) {
      return NextResponse.json(
        {
          success: false,
          error: "Configuração de e-mail não encontrada",
          message: configValidation.error,
        },
        { status: 500 },
      );
    }

    const body = await request.json();
    const { type, to, subject, data, html, replyTo } = body;

    // Validações básicas
    if (!to) {
      return NextResponse.json(
        {
          success: false,
          error: "Destinatário não informado",
        },
        { status: 400 },
      );
    }

    if (!subject && type !== "contact") {
      return NextResponse.json(
        {
          success: false,
          error: "Assunto não informado",
        },
        { status: 400 },
      );
    }

    let emailHtml: string;
    let emailSubject: string;

    // Determinar template e assunto baseado no tipo
    switch (type) {
      case "contact": {
        // E-mail de formulário de contato
        if (!data || !data.nome || !data.email || !data.mensagem) {
          return NextResponse.json(
            {
              success: false,
              error: "Dados incompletos para formulário de contato",
            },
            { status: 400 },
          );
        }

        emailSubject = `Nova Mensagem de Contato: ${data.servico || "Sem categoria"}`;
        emailHtml = emailTemplates.contactForm(data);

        // Enviar e-mail para o administrador
        const adminResult = await sendEmail({
          to: process.env.EMAIL_ADMIN || "contato@ismaelcode.dev.br",
          subject: emailSubject,
          html: emailHtml,
          replyTo: data.email,
        });

        if (!adminResult.success) {
          return NextResponse.json(
            {
              success: false,
              error: "Erro ao enviar e-mail",
              details: adminResult.error,
            },
            { status: 500 },
          );
        }

        // Enviar confirmação para o cliente
        const confirmationHtml = emailTemplates.contactConfirmation({
          nome: data.nome,
        });

        await sendEmail({
          to: data.email,
          subject: "Mensagem Recebida - José Ismael Correia",
          html: confirmationHtml,
        });

        return NextResponse.json({
          success: true,
          messageId: adminResult.messageId,
          message: "E-mail enviado com sucesso",
        });
      }

      case "notification": {
        // E-mail de notificação genérica
        if (!html && !data) {
          return NextResponse.json(
            {
              success: false,
              error: "Conteúdo do e-mail não informado",
            },
            { status: 400 },
          );
        }

        emailHtml = html || `<p>${JSON.stringify(data, null, 2)}</p>`;
        emailSubject = subject;

        const result = await sendEmail({
          to,
          subject: emailSubject,
          html: emailHtml,
          replyTo,
        });

        if (!result.success) {
          return NextResponse.json(
            {
              success: false,
              error: "Erro ao enviar e-mail",
              details: result.error,
            },
            { status: 500 },
          );
        }

        return NextResponse.json({
          success: true,
          messageId: result.messageId,
          message: "E-mail enviado com sucesso",
        });
      }

      case "custom": {
        // E-mail customizado
        if (!html) {
          return NextResponse.json(
            {
              success: false,
              error: "HTML do e-mail não informado",
            },
            { status: 400 },
          );
        }

        emailHtml = html;
        emailSubject = subject;

        const result = await sendEmail({
          to,
          subject: emailSubject,
          html: emailHtml,
          replyTo,
        });

        if (!result.success) {
          return NextResponse.json(
            {
              success: false,
              error: "Erro ao enviar e-mail",
              details: result.error,
            },
            { status: 500 },
          );
        }

        return NextResponse.json({
          success: true,
          messageId: result.messageId,
          message: "E-mail enviado com sucesso",
        });
      }

      default:
        return NextResponse.json(
          {
            success: false,
            error: "Tipo de e-mail não reconhecido",
            validTypes: ["contact", "notification", "custom"],
          },
          { status: 400 },
        );
    }
  } catch (error: any) {
    console.error("Erro ao processar requisição de e-mail:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Erro interno do servidor",
        message: error.message,
      },
      { status: 500 },
    );
  }
}

/**
 * GET /api/email/send
 * Verificar status da configuração de e-mail
 */
export async function GET() {
  try {
    const validation = validateEmailConfig();

    return NextResponse.json({
      configured: validation.valid,
      error: validation.error,
      message: validation.valid
        ? "Configuração de e-mail válida"
        : "Configuração de e-mail inválida ou incompleta",
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        configured: false,
        error: error.message,
        message: "Erro ao verificar configuração de e-mail",
      },
      { status: 500 },
    );
  }
}
