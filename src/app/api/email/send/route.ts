import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { sendEmail, emailTemplates, validateEmailConfig } from "@/lib/email";
import { panelEmailSchema } from "@/lib/email/validation";
import { getEnvFileName } from "@/lib/env";
import { sendMetaCapiLeadEvent } from "@/lib/tracking/metaCapi";
import { findOrCreatePublicClient } from "@/lib/clientes/repository";
import { getDefaultPipeline } from "@/lib/crm/pipelines/repository";
import { getNotifyEmailOnContact } from "@/lib/provaSocial/repository";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { contactFormSchema } from "@/utils/validations";

/**
 * POST /api/email/send
 *
 * Endpoint para envio de e-mails através do servidor SMTP. O tipo "contact"
 * (formulário de contato do site) SEMPRE cria um card no CRM primeiro — o
 * e-mail de aviso ao admin é só uma notificação adicional, controlada por
 * Configurações > Notificações do site (ver getNotifyEmailOnContact) e nunca
 * pode derrubar o registro do lead se o SMTP falhar (§28 do briefing Combos
 * Site: "salvar formulário → criar CRM → emailEnabled? → enviar e-mail").
 *
 * Body:
 * - type: tipo de e-mail ('contact', 'notification', 'custom')
 * - to: destinatário (string ou array)
 * - subject: assunto
 * - data: dados do e-mail (varia conforme o tipo)
 * - html: HTML customizado (opcional, para tipo 'custom')
 * - eventId/pageUrl: (só tipo 'contact') id de dedup e URL de origem para o
 *   evento de conversão Meta CAPI — ver src/lib/tracking/metaCapi.ts
 *
 * Segurança (Etapa 3.0A + 3.0A hardening #2): "contact" continua público (é
 * o formulário do site) — ganhou rate limit por IP e validação de formato
 * server-side (contactFormSchema, o mesmo schema já usado no client), com
 * os valores externos escapados antes de entrar no HTML do e-mail (ver
 * lib/email/sender.ts). "notification" e "custom" aceitam destinatário/HTML
 * livres — NUNCA mais utilizáveis anonimamente como relay de SMTP: exigem
 * `requireAdmin()` (menor privilégio — nenhum dos dois tem consumidor
 * legítimo hoje que precise de menos que isso; um colaborador comum não
 * pode escolher destinatário/conteúdo livre usando o SMTP corporativo) e
 * rate limit por usuário+IP. Se um fluxo legítimo de "notification" surgir
 * no futuro, ele deve chamar `sendEmail` direto (server-side) ou ganhar
 * autorização específica na própria feature — não reabrir este endpoint
 * pra `requireAuth()` preventivamente. `From` sempre vem de
 * `getEmailConfig()` (nunca do body, em nenhum tipo) — isso já era verdade
 * antes desta mudança.
 */
function clientIp(request: NextRequest): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(request: NextRequest) {
  try {
    const envFileName = getEnvFileName();
    const body = await request.json();
    const { type, eventId, pageUrl } = body;
    let { to, subject, data, html, replyTo } = body;

    if (type === "contact") {
      const ip = clientIp(request);
      const limit = rateLimit(`email-send:contact:${ip}`, 5, 60_000);
      if (!limit.ok) {
        return NextResponse.json(
          {
            success: false,
            error: `Muitas tentativas seguidas. Tente novamente em ${limit.retryAfterSeconds}s.`,
          },
          { status: 429 },
        );
      }

      const contactData = contactFormSchema.parse(data);

      // 1) CRM primeiro — isto é o que não pode ser perdido. Client
      // (dedupe por e-mail/whatsapp) + Deal na etapa inicial do pipeline de
      // marketing, mesmo padrão de /api/public/leads e /api/public/diagnostico.
      const { client } = await findOrCreatePublicClient({
        nome: contactData.nome,
        whatsapp: contactData.telefone || "",
        email: contactData.email,
        space: "marketing",
        notes: contactData.mensagem,
      });
      const pipeline = await getDefaultPipeline("leadforge", "marketing");
      const initialStage =
        pipeline.stages.find((s) => s.isInitial) ?? pipeline.stages[0];
      const deal = await prisma.deal.create({
        data: {
          tenantId: "leadforge",
          space: "marketing",
          title: `Contato: ${contactData.servico || "Sem categoria"} — ${contactData.nome}`,
          clientId: client.id,
          stage: "NEW_LEAD",
          pipelineId: pipeline.id,
          stageId: initialStage?.id,
          source: "Site (Formulário de Contato)",
          interest: contactData.servico || null,
          nextAction: `Responder pedido de orçamento (${contactData.servico || "sem categoria"})`,
          metadata: {
            pageUrl: pageUrl ?? null,
          } as Prisma.InputJsonValue,
        },
      });

      // 2) E-mail de aviso ao admin — best-effort: controlado pelo toggle e
      // nunca falha a requisição (o card já está salvo acima).
      let emailSent = false;
      const notify = await getNotifyEmailOnContact();
      const adminEmail = process.env.EMAIL_ADMIN;
      if (notify && adminEmail && validateEmailConfig().valid) {
        try {
          const adminResult = await sendEmail({
            to: adminEmail,
            subject: `Nova Mensagem de Contato: ${contactData.servico || "Sem categoria"}`,
            html: emailTemplates.contactForm(contactData),
            replyTo: contactData.email,
            senderProfile: "CONTACT",
          });
          emailSent = adminResult.success;
          if (!adminResult.success) {
            console.error(
              "[Contato] card criado, e-mail de aviso ao admin falhou:",
              adminResult.error,
            );
          }
        } catch (err) {
          console.error(
            "[Contato] card criado, e-mail de aviso ao admin lançou erro:",
            err instanceof Error ? err.message : err,
          );
        }
      }

      // Confirmação pro visitante — cortesia de UX, independente do toggle
      // acima (aquele é só o aviso PRA NÓS). Também best-effort.
      if (validateEmailConfig().valid) {
        try {
          await sendEmail({
            to: contactData.email,
            subject: "Mensagem Recebida - José Ismael Correia",
            html: emailTemplates.contactConfirmation({
              nome: contactData.nome,
            }),
            senderProfile: "CONTACT",
          });
        } catch (err) {
          console.error(
            "[Contato] card criado, confirmação ao visitante falhou:",
            err instanceof Error ? err.message : err,
          );
        }
      }

      // Conversão de negócio real (pedido de orçamento). Nunca lança —
      // ver src/lib/tracking/metaCapi.ts.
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
        email: contactData.email,
        phone: contactData.telefone,
        fullName: contactData.nome,
        customData: { content_name: "orcamento", servico: contactData.servico },
      });

      return NextResponse.json({
        success: true,
        dealId: deal.id,
        emailSent,
        eventId: finalEventId,
      });
    }

    if (type === "notification" || type === "custom") {
      // Painel: nunca anônimo, e nunca um colaborador comum — os dois
      // permitem escolher destinatário/conteúdo livre pelo SMTP
      // corporativo, e nenhum dos dois tem consumidor legítimo hoje que
      // precise de menos que admin (princípio do menor privilégio).
      const user = await requireAdmin();
      const ip = clientIp(request);
      const limit = rateLimit(
        `email-send:panel:${user.id}:${ip}`,
        20,
        10 * 60_000,
      );
      if (!limit.ok) {
        return NextResponse.json(
          {
            success: false,
            error: `Muitas tentativas seguidas. Tente novamente em ${limit.retryAfterSeconds}s.`,
          },
          { status: 429 },
        );
      }
      const parsed = panelEmailSchema.parse(body);
      to = parsed.to;
      subject = parsed.subject;
      html = parsed.html;
      data = parsed.data;
      replyTo = parsed.replyTo;
    }

    // Demais tipos ('notification', 'custom') são puramente envio de
    // e-mail — aqui sim a configuração de SMTP é um pré-requisito real.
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

    if (!to) {
      return NextResponse.json(
        { success: false, error: "Destinatário não informado" },
        { status: 400 },
      );
    }
    if (!subject) {
      return NextResponse.json(
        { success: false, error: "Assunto não informado" },
        { status: 400 },
      );
    }

    let emailHtml: string;
    let emailSubject: string;

    switch (type) {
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
    return handleApiError(error);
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
