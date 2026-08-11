import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { sendEmail, emailTemplates, validateEmailConfig } from "@/lib/email";
import { getEnvFileName } from "@/lib/env";
import { sendMetaCapiLeadEvent } from "@/lib/tracking/metaCapi";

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
 * - eventId/pageUrl: (só tipo 'contact') id de dedup e URL de origem para o
 *   evento de conversão Meta CAPI — ver src/lib/tracking/metaCapi.ts
 */
export async function POST(request: NextRequest) {
  try {
    const envFileName = getEnvFileName();

    // Validar configurações de e-mail
    const configValidation = validateEmailConfig();
    if (!configValidation.valid) {
      return NextResponse.json(
        {
          success: false,
          error: "Configuração de e-mail não encontrada",
          message: `${configValidation.error}. Configure as variáveis no arquivo ${envFileName}.`,
        },
        { status: 500 },
      );
    }

    const body = await request.json();
    const { type, to, subject, data, html, replyTo, eventId, pageUrl } = body;

    // Validações básicas
    // Para tipo "contact", o destinatário é definido por EMAIL_ADMIN, então não precisa de "to"
    if (!to && type !== "contact") {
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

        // Verificar se EMAIL_ADMIN está configurado
        const adminEmail = process.env.EMAIL_ADMIN;
        if (!adminEmail) {
          return NextResponse.json(
            {
              success: false,
              error: `EMAIL_ADMIN não configurado. Configure a variável de ambiente EMAIL_ADMIN no arquivo ${envFileName}.`,
            },
            { status: 500 },
          );
        }

        emailSubject = `Nova Mensagem de Contato: ${data.servico || "Sem categoria"}`;
        emailHtml = emailTemplates.contactForm(data);

        // Enviar e-mail para o administrador
        const adminResult = await sendEmail({
          to: adminEmail,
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

        // Conversão de negócio real (pedido de orçamento) — dispara mesmo
        // este formulário não gravando Client/Deal no CRM. Nunca lança;
        // falha aqui não pode derrubar a confirmação já enviada ao usuário.
        const finalEventId =
          typeof eventId === "string" && eventId ? eventId : randomUUID();
        await sendMetaCapiLeadEvent(request, {
          eventId: finalEventId,
          eventSourceUrl:
            typeof pageUrl === "string" && pageUrl
              ? pageUrl
              : request.headers.get("referer") ||
                "https://leadforgedigital.com.br/",
          fallbackPath: "/",
          email: data.email,
          phone: data.telefone,
          fullName: data.nome,
          customData: { content_name: "orcamento", servico: data.servico },
        });

        return NextResponse.json({
          success: true,
          messageId: adminResult.messageId,
          eventId: finalEventId,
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
  } catch (error: unknown) {
    console.error("Erro ao processar requisição de e-mail:", error);
    const errorMessage =
      error instanceof Error ? error.message : "Erro desconhecido";
    return NextResponse.json(
      {
        success: false,
        error: "Erro interno do servidor",
        message: errorMessage,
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
  } catch (error: unknown) {
    const errorMessage =
      error instanceof Error ? error.message : "Erro desconhecido";
    return NextResponse.json(
      {
        configured: false,
        error: errorMessage,
        message: "Erro ao verificar configuração de e-mail",
      },
      { status: 500 },
    );
  }
}
